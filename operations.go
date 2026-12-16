package main

import (
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"gopkg.in/yaml.v3"
)

// The Operations role: the user works with a kubeconfig an admin manages for them. They
// never see, download or change it, and the scopes limit what KubeLamp lets them do
// with it:
//
//	view  every page, logs, exec, file transfer, file explorer, the connectivity
//	      inspector and a read-only kubectl console; no edit, scale, restart, delete,
//	      CronJob "Run now", cordon, or LampBee changes
//	edit  also all of that: whatever the kubeconfig itself allows
//
// View is always on. Kubernetes still checks every call against the kubeconfig's own
// RBAC; the scopes only take away.

const (
	roleAdmin      = "admin"
	roleUser       = "user"
	roleOperations = "operations"

	scopeView = "view"
	scopeEdit = "edit"
)

func (u *User) Operations() bool { return u != nil && u.Role == roleOperations }

// CanEdit: everyone but an Operations user without the edit scope.
func (u *User) CanEdit() bool {
	if u == nil || !u.Operations() {
		return true
	}
	for _, s := range u.Scopes {
		if s == scopeEdit {
			return true
		}
	}
	return false
}

// normScopes keeps known scopes, in order, always with view.
func normScopes(in []string) []string {
	out := []string{scopeView}
	for _, s := range in {
		if strings.EqualFold(strings.TrimSpace(s), scopeEdit) {
			return append(out, scopeEdit)
		}
	}
	return out
}

func scopeNote(u *User) string {
	if !u.Operations() {
		return ""
	}
	return ", scopes " + strings.Join(u.Scopes, "+")
}

// canEdit is the per-request check: off with -read-only, and for view-only Operations users.
func (s *Server) canEdit(r *http.Request) bool {
	if s.readOnly {
		return false
	}
	if s.users == nil {
		return true
	}
	return reqUser(r).CanEdit()
}

func (s *Server) isOperations(r *http.Request) bool {
	return s.users != nil && reqUser(r).Operations()
}

// ---------------------------------------------------------------- the managed kubeconfig

// kept apart from the user's own kubeconfigs folder so the routes that list, read and
// edit uploaded files never reach it
func (s *UserStore) managedDir(id string) string { return filepath.Join(s.dir, "users", id, "managed") }
func (s *UserStore) managedPath(id string) string {
	return filepath.Join(s.managedDir(id), "kubeconfig.yaml")
}

type kcPayload struct {
	Name string `json:"name"`
	YAML string `json:"yaml"`
}

// ManagedKubeconfig is what admins see about an Operations user's kubeconfig (never its content).
type ManagedKubeconfig struct {
	Name     string    `json:"name"`
	Contexts []string  `json:"contexts"`
	Size     int       `json:"size"`
	Updated  time.Time `json:"updated"`
	By       string    `json:"by,omitempty"`
	Error    string    `json:"error,omitempty"`
}

// AdminUserView is a row of the admin's Users table.
type AdminUserView struct {
	UserView
	Kubeconfig *ManagedKubeconfig `json:"kubeconfig,omitempty"`
}

func (s *UserStore) adminView(u *User) AdminUserView {
	v := AdminUserView{UserView: u.view()}
	if u.Operations() {
		v.Kubeconfig = s.managedInfo(u.ID)
	}
	return v
}

func (s *UserStore) managedInfo(id string) *ManagedKubeconfig {
	b, err := os.ReadFile(s.managedPath(id))
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return &ManagedKubeconfig{Error: err.Error(), Contexts: []string{}}
	}
	m := ManagedKubeconfig{Size: len(b), Contexts: []string{}}
	if mb, err := os.ReadFile(filepath.Join(s.managedDir(id), "meta.json")); err == nil {
		_ = json.Unmarshal(mb, &m)
	}
	m.Size, m.Contexts = len(b), []string{}
	var f kcFile
	if err := yaml.Unmarshal(b, &f); err != nil {
		m.Error = err.Error()
	}
	for _, c := range f.Contexts {
		m.Contexts = append(m.Contexts, c.Name)
	}
	if m.Name == "" {
		m.Name = "kubeconfig"
	}
	return &m
}

// checkManagedKubeconfig validates a kubeconfig an admin gives an Operations user. It is
// held to the rules of browser uploads, unless the admin runs KubeLamp on their own machine.
func (s *Server) checkManagedKubeconfig(p kcPayload) ([]byte, string, error) {
	b := []byte(p.YAML)
	if strings.TrimSpace(p.YAML) == "" {
		return nil, "", errors.New("the kubeconfig is empty")
	}
	if len(b) > maxKubeconfigSize {
		return nil, "", errors.New("the kubeconfig is too large")
	}
	if _, err := checkUploadedKubeconfig(b, s.localOnly); err != nil {
		return nil, "", err
	}
	tmp, err := os.CreateTemp("", "kl-managed-*.yaml")
	if err != nil {
		return nil, "", err
	}
	defer os.Remove(tmp.Name())
	_, werr := tmp.Write(b)
	tmp.Close()
	if werr != nil {
		return nil, "", werr
	}
	if _, err := loadKubeconfig([]string{tmp.Name()}); err != nil {
		return nil, "", err
	}
	name := strings.Trim(unsafeName.ReplaceAllString(p.Name, "-"), "-.")
	if name == "" {
		name = "kubeconfig"
	}
	if len(name) > 80 {
		name = name[:80]
	}
	return b, name, nil
}

func (s *UserStore) writeManaged(id string, b []byte, name, by string) error {
	dir := s.managedDir(id)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	if err := writeFileAtomic(s.managedPath(id), b, 0o600); err != nil {
		return err
	}
	meta, _ := json.Marshal(ManagedKubeconfig{Name: name, Updated: time.Now().UTC(), By: by})
	return writeFileAtomic(filepath.Join(dir, "meta.json"), meta, 0o600)
}

func (s *UserStore) removeManaged(id string) { _ = os.RemoveAll(s.managedDir(id)) }

func fileExists(p string) bool {
	_, err := os.Stat(p)
	return err == nil
}

// writeFileAtomic writes through a fresh temporary file in the same folder, so a crash
// never leaves half a file, and a stale temporary file can't block the write.
func writeFileAtomic(path string, b []byte, perm os.FileMode) error {
	f, err := os.CreateTemp(filepath.Dir(path), "."+filepath.Base(path)+".*.tmp")
	if err != nil {
		return err
	}
	tmp := f.Name()
	_, err = f.Write(b)
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err == nil {
		err = os.Chmod(tmp, perm)
	}
	if err == nil {
		err = os.Rename(tmp, path)
	}
	if err != nil {
		os.Remove(tmp)
	}
	return err
}

// ---------------------------------------------------------------- the gate

// opsDenied says why this request is refused for an Operations user ("" = allowed). It
// runs for every API call, before the handlers, so no route can be missed by a button
// that is merely hidden.
func opsDenied(u *User, r *http.Request) string {
	if !u.Operations() {
		return ""
	}
	m, p := r.Method, r.URL.Path
	switch {
	case p == "/api/kubeconfig" && m != http.MethodGet,
		strings.HasPrefix(p, "/api/kubeconfig/"),
		p == "/api/access" && m != http.MethodGet:
		return "your kubeconfig is managed by an admin"
	}
	if u.CanEdit() {
		return ""
	}
	switch {
	case p == "/api/object" && (m == http.MethodPut || m == http.MethodDelete || m == http.MethodPost || m == http.MethodPatch),
		p == "/api/action",
		p == "/api/agent/confirm":
		return "your account has the View scope only: editing, scaling, restarting and deleting are turned off. Ask an admin for the Edit scope"
	}
	return ""
}

// redactManagedSources hides where an Operations user's kubeconfig is kept.
func redactManagedSources(src []KubeconfigSource) []KubeconfigSource {
	for i := range src {
		src[i].Path, src[i].Name, src[i].Uploaded = "", "Managed by an admin", false
	}
	return src
}

// liveUser is the current state of the request's user: a console stays open for hours,
// and an admin may change the user's scopes meanwhile.
func (s *Server) liveUser(r *http.Request) *User {
	u := reqUser(r)
	if s.users == nil || u == nil {
		return u
	}
	s.users.mu.Lock()
	defer s.users.mu.Unlock()
	if real := s.users.byID(u.ID); real != nil {
		cp := *real
		return &cp
	}
	return &User{ID: u.ID, Role: roleOperations} // deleted: as little as possible
}

func (s *Server) liveCanEdit(r *http.Request) bool {
	if s.readOnly {
		return false
	}
	if s.users == nil {
		return true
	}
	return s.liveUser(r).CanEdit()
}

func (s *Server) liveOperations(r *http.Request) bool {
	return s.users != nil && s.liveUser(r).Operations()
}

// checkManagedArgs keeps an Operations user from reading the credentials of the
// kubeconfig an admin manages for them.
func checkManagedArgs(args []string) error {
	cfg := false
	for _, a := range args {
		if a == "--" {
			break
		}
		if a == "config" {
			cfg = true
		}
		if cfg && (a == "--raw" || a == "--flatten" || strings.HasPrefix(a, "--raw=") || strings.HasPrefix(a, "--flatten=")) {
			return errors.New("your kubeconfig is managed by an admin: `kubectl config view --raw / --flatten` isn't available")
		}
	}
	return nil
}

// checkDataWritable warns once at start when the data folder can't be written: sessions,
// users, alerts and settings would then be lost on restart.
func checkDataWritable(dir string) {
	p := filepath.Join(dir, ".write-check")
	if err := writeFileAtomic(p, []byte("ok"), 0o600); err != nil {
		log.Printf("warning: KubeLamp can't write to its data folder %s (%v). It runs as user id %d, group id %d: "+
			"give that user write access (Kubernetes: securityContext.fsGroup, or an initContainer that runs chown), "+
			"or users are signed out and changes are lost on restart", dir, err, os.Getuid(), os.Getgid())
		return
	}
	_ = os.Remove(p)
}
