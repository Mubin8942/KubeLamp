package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"time"
)

// HTTP API for LampBee. Everyone signed in can chat when an admin has turned it on;
// only admins see or change its settings. Answers stream as one JSON event per line.

func (s *Server) agentRoutes(mux *http.ServeMux) {
	a := s.agent
	ready := func(w http.ResponseWriter) bool {
		if a == nil {
			writeErr(w, 503, errors.New("LampBee is not available: the secret key in the data folder could not be read"))
			return false
		}
		return true
	}
	admin := func(w http.ResponseWriter, r *http.Request) bool {
		if !ready(w) {
			return false
		}
		if !s.isAdmin(r) {
			writeErr(w, 403, errors.New("only admins can configure LampBee"))
			return false
		}
		return true
	}
	who := func(r *http.Request) string {
		if u := reqUser(r); u != nil {
			return u.Username
		}
		return "local"
	}
	decode := func(w http.ResponseWriter, r *http.Request, v any) bool {
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(v); err != nil {
			writeErr(w, 400, fmt.Errorf("bad request: %v", err))
			return false
		}
		return true
	}

	mux.HandleFunc("GET /api/agent/status", func(w http.ResponseWriter, r *http.Request) {
		if a == nil {
			writeJSON(w, 200, map[string]any{"enabled": false})
			return
		}
		c := a.config()
		_, _, err := a.ready()
		writeJSON(w, 200, map[string]any{"enabled": c.Enabled && err == nil, "model": c.Model, "allowChanges": c.AllowChanges && s.canEdit(r),
			"canConfigure": s.isAdmin(r), "problem": errText(err, c.Enabled)})
	})

	view := func() map[string]any {
		c := a.config()
		set := c.APIKey != ""
		c.APIKey = ""
		return map[string]any{"config": c, "keySet": set, "providers": agentProviders, "readOnly": s.readOnly}
	}
	mux.HandleFunc("GET /api/agent/config", func(w http.ResponseWriter, r *http.Request) {
		if admin(w, r) {
			writeJSON(w, 200, view())
		}
	})

	// save; an empty apiKey keeps the saved one, clearKey removes it
	mux.HandleFunc("PUT /api/agent/config", func(w http.ResponseWriter, r *http.Request) {
		if !admin(w, r) {
			return
		}
		var req struct {
			AgentConfig
			ClearKey bool `json:"clearKey"`
		}
		if !decode(w, r, &req) {
			return
		}
		c := req.AgentConfig
		old := a.config()
		switch {
		case req.ClearKey:
			c.APIKey = ""
		case strings.TrimSpace(c.APIKey) == "":
			c.APIKey = old.APIKey
		default:
			sealed, err := a.box.seal(strings.TrimSpace(c.APIKey))
			if err != nil {
				writeErr(w, 500, err)
				return
			}
			c.APIKey = sealed
		}
		if err := c.normalize(); err != nil {
			writeErr(w, 400, err)
			return
		}
		if c.Enabled && c.APIKey == "" && c.Provider != "custom" {
			writeErr(w, 400, errors.New("add the API key before turning LampBee on"))
			return
		}
		c.Updated, c.UpdatedBy = a.now(), who(r)
		if err := a.save(c); err != nil {
			writeErr(w, 500, err)
			return
		}
		log.Printf("lampbee: settings saved by %s (on=%v model=%s changes=%v)", c.UpdatedBy, c.Enabled, c.Model, c.AllowChanges)
		writeJSON(w, 200, view())
	})

	// the provider's models (for the picker): with a key typed in the form, or the saved one
	mux.HandleFunc("POST /api/agent/models", func(w http.ResponseWriter, r *http.Request) {
		if !admin(w, r) {
			return
		}
		var req struct {
			Provider string `json:"provider"`
			BaseURL  string `json:"baseUrl"`
			APIKey   string `json:"apiKey"`
		}
		if !decode(w, r, &req) {
			return
		}
		c := a.config()
		c.Provider, c.BaseURL, c.Model = req.Provider, req.BaseURL, "x"
		if err := c.normalize(); err != nil {
			writeErr(w, 400, err)
			return
		}
		key := strings.TrimSpace(req.APIKey)
		if key == "" {
			key, _ = a.box.open(a.config().APIKey)
		}
		models, err := a.models(r.Context(), c, key)
		if err != nil {
			writeErr(w, 502, err)
			return
		}
		writeJSON(w, 200, models)
	})

	// a short question to the provider with the saved settings
	mux.HandleFunc("POST /api/agent/test", func(w http.ResponseWriter, r *http.Request) {
		if !admin(w, r) {
			return
		}
		c := a.config()
		key, err := a.box.open(c.APIKey)
		if err != nil {
			writeErr(w, 500, err)
			return
		}
		if c.Model == "" {
			writeErr(w, 400, errors.New("pick a model and save first"))
			return
		}
		start := time.Now()
		resp, err := a.chat(r.Context(), c, key, llmRequest{Model: c.Model, MaxTokens: 50, Messages: []llmMsg{{Role: "user", Content: strp("Reply with the single word OK.")}}})
		if err != nil {
			writeErr(w, 502, err)
			return
		}
		writeJSON(w, 200, map[string]any{"model": firstNonEmpty(resp.Model, c.Model), "reply": short(resp.Choices[0].Message.text(), 200), "ms": time.Since(start).Milliseconds()})
	})

	stream := func(w http.ResponseWriter) func(agentEvent) {
		w.Header().Set("Content-Type", "application/x-ndjson")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Accel-Buffering", "no")
		fl, _ := w.(http.Flusher)
		enc := json.NewEncoder(w)
		return func(e agentEvent) {
			_ = enc.Encode(e)
			if fl != nil {
				fl.Flush()
			}
		}
	}

	mux.HandleFunc("POST /api/agent/chat", func(w http.ResponseWriter, r *http.Request) {
		if !ready(w) {
			return
		}
		var req struct {
			Conv      string `json:"conv"`
			Message   string `json:"message"`
			Cluster   string `json:"cluster"`
			Namespace string `json:"namespace"`
		}
		if !decode(w, r, &req) {
			return
		}
		cfg, key, err := a.ready()
		if err != nil {
			writeErr(w, 409, err)
			return
		}
		req.Message = strings.TrimSpace(req.Message)
		if req.Message == "" || len(req.Message) > 4000 {
			writeErr(w, 400, errors.New("write a message (at most 4000 characters)"))
			return
		}
		user := reqUserID(r)
		if !a.allow(user, cfg.UserLimit) {
			writeErr(w, 429, fmt.Errorf("you have asked LampBee %d questions in the last hour, the limit an admin set; try again later", cfg.UserLimit))
			return
		}
		conv := a.conversation(req.Conv, user)
		if !conv.mu.TryLock() {
			writeErr(w, 409, errors.New("LampBee is still answering your previous message"))
			return
		}
		defer conv.mu.Unlock()
		select { // server-wide limit on questions running at once
		case a.busy <- struct{}{}:
			defer func() { <-a.busy }()
		case <-time.After(30 * time.Second):
			writeErr(w, 503, errors.New("LampBee is busy with other questions; try again in a minute"))
			return
		}
		emit := stream(w)
		emit(agentEvent{T: "conv", Conv: conv.ID})
		if !s.canEdit(r) {
			cfg.AllowChanges = false // a view-only user: LampBee only looks things up
		}
		t := &agentTurn{a: a, reg: s.R(r), user: who(r), cfg: cfg, key: key, conv: conv, emit: emit}
		t.page.Cluster, t.page.Namespace = req.Cluster, req.Namespace
		if t.reg.Get(t.page.Cluster) == nil {
			t.page.Cluster, t.page.Namespace = "", ""
		}
		ctx, cancel := context.WithTimeout(r.Context(), 5*time.Minute)
		defer cancel()
		t.run(ctx, req.Message)
		conv.Updated = a.now()
		emit(agentEvent{T: "done"})
	})

	// Confirm or Cancel on a change card
	mux.HandleFunc("POST /api/agent/confirm", func(w http.ResponseWriter, r *http.Request) {
		if !ready(w) {
			return
		}
		var req struct {
			Conv    string `json:"conv"`
			ID      string `json:"id"`
			Approve bool   `json:"approve"`
		}
		if !decode(w, r, &req) {
			return
		}
		cfg, _, err := a.ready()
		if err != nil {
			writeErr(w, 409, err)
			return
		}
		user := reqUserID(r)
		a.mu.Lock()
		conv := a.convs[req.Conv]
		a.mu.Unlock()
		if conv == nil || conv.User != user {
			writeErr(w, 404, errors.New("this conversation has ended; ask again"))
			return
		}
		if !conv.mu.TryLock() {
			writeErr(w, 409, errors.New("LampBee is still answering"))
			return
		}
		defer conv.mu.Unlock()
		act := conv.Pending
		if act == nil || act.ID != req.ID {
			writeErr(w, 409, errors.New("this change is no longer waiting for you: ask again"))
			return
		}
		conv.Pending = nil
		emit := stream(w)
		if !req.Approve {
			conv.Msgs = append(conv.Msgs, llmMsg{Role: "user", Content: strp("(I cancelled: " + act.Title + ".)")})
			log.Printf("lampbee: user=%s cancelled %q", who(r), act.Title)
			emit(agentEvent{T: "result", OK: false, Text: "Cancelled: " + act.Title + ". Nothing was changed."})
			emit(agentEvent{T: "done"})
			return
		}
		if !cfg.AllowChanges || !s.canEdit(r) {
			emit(agentEvent{T: "result", Text: "Changes through LampBee are turned off; nothing was changed."})
			emit(agentEvent{T: "done"})
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
		defer cancel()
		err = a.execute(ctx, s.R(r), act)
		where := fmt.Sprintf("%s (namespace %s, cluster %s)", act.Title, act.NS, act.Cluster)
		if err != nil {
			log.Printf("lampbee: user=%s confirmed %q: FAILED: %v", who(r), where, err)
			conv.Msgs = append(conv.Msgs, llmMsg{Role: "user", Content: strp("(I confirmed " + act.Title + ", but it failed: " + err.Error() + ")")})
			emit(agentEvent{T: "result", OK: false, Text: "Failed: " + where + ": " + err.Error()})
		} else {
			log.Printf("lampbee: user=%s confirmed %q: done", who(r), where)
			conv.Msgs = append(conv.Msgs, llmMsg{Role: "user", Content: strp("(I confirmed and it was done: " + where + ".)")})
			emit(agentEvent{T: "result", OK: true, Text: "Done: " + where + "."})
		}
		emit(agentEvent{T: "done"})
	})

	mux.HandleFunc("POST /api/agent/reset", func(w http.ResponseWriter, r *http.Request) {
		if !ready(w) {
			return
		}
		var req struct {
			Conv string `json:"conv"`
		}
		if !decode(w, r, &req) {
			return
		}
		a.mu.Lock()
		if c := a.convs[req.Conv]; c != nil && c.User == reqUserID(r) {
			delete(a.convs, req.Conv)
		}
		a.mu.Unlock()
		writeJSON(w, 200, map[string]bool{"ok": true})
	})
}

func errText(err error, enabled bool) string {
	if err == nil || !enabled {
		return ""
	}
	return err.Error()
}

type agentModel struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Tools   bool   `json:"tools"`             // the provider says it can call tools
	Context int    `json:"context,omitempty"` // input tokens
	Tier    string `json:"tier,omitempty"`    // GitHub Models rate limit tier (low / high)
}

// not chat models: speech, images, embeddings, safety classifiers
var notChatModel = regexp.MustCompile(`(?i)whisper|tts|speech|dall-e|image|embed|moderation|guard|rerank|transcribe|audio`)

// modelListURL: where the provider lists its models. GitHub Models keeps its catalog
// next to the inference API, not under it.
func modelListURL(base string) string {
	if u, err := url.Parse(base); err == nil && u.Host == "models.github.ai" {
		return u.Scheme + "://" + u.Host + "/catalog/models"
	}
	return base + "/models"
}

// models lists the provider's chat models, only those that can call tools when the
// provider says (OpenRouter's supported_parameters, GitHub's capabilities).
func (a *Agent) models(ctx context.Context, c AgentConfig, key string) ([]agentModel, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, modelListURL(c.BaseURL), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")
	if req.URL.Host == "models.github.ai" { // GitHub's API conventions
		req.Header.Set("Accept", "application/vnd.github+json")
		req.Header.Set("X-GitHub-Api-Version", "2022-11-28")
	}
	if key != "" {
		req.Header.Set("Authorization", "Bearer "+key)
	}
	resp, err := agentHTTP(c).Do(req)
	if err != nil {
		return nil, fmt.Errorf("the AI provider is not reachable: %v", err)
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(resp.Body, 32<<20))
	if resp.StatusCode/100 != 2 {
		return nil, providerError(resp.StatusCode, short(string(b), 300))
	}
	ms, err := parseModelList(b)
	if err != nil { // say where the answer came from: the provider, or a proxy on the way
		err = fmt.Errorf("%v [from %s: HTTP %d, content type %q, server %q]", err, modelListURL(c.BaseURL), resp.StatusCode,
			resp.Header.Get("Content-Type"), resp.Header.Get("Server"))
		log.Printf("lampbee: model list from %s: %v", modelListURL(c.BaseURL), err)
	}
	return ms, err
}

// parseModelList reads a provider's model list, leniently: {"data":[…]} (OpenAI,
// OpenRouter, Groq, Ollama…), a bare list (GitHub Models' catalog) or {"models"|"value"|
// "items":[…]}; numbers in any JSON form; entries it can't read are skipped.
func parseModelList(b []byte) ([]agentModel, error) {
	var top any
	if err := json.Unmarshal(b, &top); err != nil {
		return nil, fmt.Errorf("the provider's model list is not JSON (it starts %q): type the model ID instead", short(string(b), 160))
	}
	var items []any
	switch v := top.(type) {
	case []any:
		items = v
	case map[string]any:
		for _, k := range []string{"data", "models", "value", "items"} {
			if a, ok := v[k].([]any); ok {
				items = a
				break
			}
		}
	}
	if items == nil {
		return nil, fmt.Errorf("the provider's model list is in a format LampBee doesn't know (it starts %q): type the model ID instead", short(string(b), 160))
	}
	str := func(m map[string]any, k string) string { s, _ := m[k].(string); return s }
	num := func(v any) int {
		switch n := v.(type) {
		case float64:
			return int(n)
		case string:
			var i int
			fmt.Sscan(n, &i)
			return i
		}
		return 0
	}
	strs := func(v any) ([]string, bool) {
		a, ok := v.([]any)
		if !ok {
			return nil, false
		}
		var out []string
		for _, x := range a {
			if s, ok := x.(string); ok {
				out = append(out, strings.ToLower(s))
			}
		}
		return out, true
	}
	ms := []agentModel{}
	for _, it := range items {
		m, ok := it.(map[string]any)
		if !ok {
			continue
		}
		id := firstNonEmpty(str(m, "id"), str(m, "model"), str(m, "name"))
		if id == "" || notChatModel.MatchString(id) {
			continue
		}
		known, tools := false, false
		if ps, ok := strs(m["supported_parameters"]); ok { // OpenRouter
			known, tools = true, contains(ps, "tools")
		} else if cs, ok := strs(m["capabilities"]); ok { // GitHub Models
			known = true
			tools = contains(cs, "tool-calling") || contains(cs, "tool_calling") || contains(cs, "tools") || contains(cs, "function-calling")
		}
		if known && !tools {
			continue
		}
		ctxLen := num(m["context_length"])
		if ctxLen == 0 {
			ctxLen = num(m["context_window"])
		}
		if lim, ok := m["limits"].(map[string]any); ok && ctxLen == 0 {
			ctxLen = num(lim["max_input_tokens"])
		}
		ms = append(ms, agentModel{ID: id, Name: firstNonEmpty(str(m, "name"), id), Tools: known, Context: ctxLen, Tier: str(m, "rate_limit_tier")})
	}
	sort.Slice(ms, func(i, j int) bool { return ms[i].ID < ms[j].ID })
	return ms, nil
}
