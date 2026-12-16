package main

import (
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// signs in as the bootstrap admin and replaces its temporary password
func opsAdmin(t *testing.T, base string) *tc {
	a := newTC(t, base)
	if code, m := a.do("POST", "/api/auth/login", map[string]string{"username": "admin", "password": "admin"}); code != 200 {
		t.Fatalf("login: %d %v", code, m)
	}
	if code, m := a.do("POST", "/api/auth/password", map[string]string{"current": "admin", "new": "adm-Secret-77"}); code != 200 {
		t.Fatalf("password: %d %v", code, m)
	}
	return a
}

// creates a user and signs them in with their own password
func opsUser(t *testing.T, a *tc, body map[string]any) (*tc, map[string]any) {
	body["password"] = "temp-Pass-123"
	code, u := a.do("POST", "/api/users", body)
	if code != 200 {
		t.Fatalf("create %v: %d %v", body["username"], code, u)
	}
	c := newTC(t, a.base)
	if code, m := c.do("POST", "/api/auth/login", map[string]string{"username": body["username"].(string), "password": "temp-Pass-123"}); code != 200 {
		t.Fatalf("login: %d %v", code, m)
	}
	if code, m := c.do("POST", "/api/auth/password", map[string]string{"current": "temp-Pass-123", "new": "own-Pass-456"}); code != 200 {
		t.Fatalf("password: %d %v", code, m)
	}
	return c, u
}

func kcBody() map[string]any { return map[string]any{"name": "prod ops.yaml", "yaml": testKubeconfig} }

func TestOperationsCreateValidation(t *testing.T) {
	ts, _ := authServer(t, false)
	a := opsAdmin(t, ts.URL)
	// an Operations user needs a kubeconfig
	if code, m := a.do("POST", "/api/users", map[string]any{"username": "ops1", "password": "temp-Pass-123", "role": "operations"}); code != 400 || !strings.Contains(m["error"].(string), "kubeconfig") {
		t.Fatalf("no kubeconfig: %d %v", code, m)
	}
	// it is checked like an upload: no files on the server, no arbitrary commands
	bad := strings.Replace(testKubeconfig, "{token: abc}", "{tokenFile: /etc/shadow}", 1)
	if code, _ := a.do("POST", "/api/users", map[string]any{"username": "ops1", "password": "temp-Pass-123", "role": "operations", "kubeconfig": map[string]any{"name": "x", "yaml": bad}}); code != 400 {
		t.Fatalf("token file accepted: %d", code)
	}
	if code, _ := a.do("POST", "/api/users", map[string]any{"username": "ops1", "password": "temp-Pass-123", "role": "operations", "kubeconfig": map[string]any{"name": "x", "yaml": "not: [yaml"}}); code != 400 {
		t.Fatal("broken yaml accepted")
	}
	// nothing half-created
	if l := a.list("/api/users"); len(l) != 1 {
		t.Fatalf("users after failed creates: %v", l)
	}
	// unknown scopes are dropped, view is always there
	code, u := a.do("POST", "/api/users", map[string]any{"username": "ops1", "password": "temp-Pass-123", "role": "operations", "scopes": []string{"root", "EDIT"}, "kubeconfig": kcBody()})
	if code != 200 || u["role"] != "operations" || strings.Join(toStrings(u["scopes"]), ",") != "view,edit" || u["canEdit"] != true {
		t.Fatalf("create: %d %v", code, u)
	}
	kc, _ := u["kubeconfig"].(map[string]any)
	if kc == nil || kc["name"] != "prod-ops.yaml" || len(kc["contexts"].([]any)) != 1 || kc["size"].(float64) == 0 {
		t.Fatalf("managed kubeconfig info: %v", u["kubeconfig"])
	}
	if _, ok := kc["yaml"]; ok {
		t.Fatal("the kubeconfig content must never be returned")
	}
	// a regular user gets no scopes even if sent
	_, u2 := a.do("POST", "/api/users", map[string]any{"username": "plain", "password": "temp-Pass-123", "role": "user", "scopes": []string{"view"}})
	if u2["scopes"] != nil || u2["canEdit"] != true {
		t.Fatalf("user with scopes: %v", u2)
	}
}

func toStrings(v any) []string {
	var out []string
	for _, x := range v.([]any) {
		out = append(out, x.(string))
	}
	return out
}

func TestOperationsViewScope(t *testing.T) {
	ts, us := authServer(t, false)
	a := opsAdmin(t, ts.URL)
	v, u := opsUser(t, a, map[string]any{"username": "viewer", "role": "operations", "scopes": []string{"view"}, "kubeconfig": kcBody()})
	if u["canEdit"] != false {
		t.Fatalf("view-only user can edit: %v", u)
	}

	// what the browser is told
	_, info := v.do("GET", "/api/info", nil)
	if info["canEdit"] != false || info["managed"] != true || info["admin"] != false {
		t.Fatalf("info: %v", info)
	}
	// they get the admin's kubeconfig, without its location
	_, kc := v.do("GET", "/api/kubeconfig", nil)
	srcs := kc["sources"].([]any)
	if kc["managed"] != true || kc["needsSetup"] != false || len(srcs) != 1 || len(kc["paths"].([]any)) != 0 {
		t.Fatalf("kubeconfig: %v", kc)
	}
	src := srcs[0].(map[string]any)
	if src["path"] != "" || !strings.Contains(src["name"].(string), "admin") || len(src["contexts"].([]any)) != 1 {
		t.Fatalf("source not redacted: %v", src)
	}
	var cl []any
	if cl = v.list("/api/clusters"); len(cl) != 1 || cl[0].(map[string]any)["name"] != "CTX" {
		t.Fatalf("clusters: %v", cl)
	}

	// writes are refused before any handler runs
	for _, rq := range []struct{ m, p string }{
		{"PUT", "/api/object?ctx=CTX&group=apps&resource=deployments&ns=a&name=b"},
		{"DELETE", "/api/object?ctx=CTX&resource=pods&ns=a&name=b"},
		{"POST", "/api/action?ctx=CTX"},
		{"POST", "/api/agent/confirm"},
	} {
		code, m := v.do(rq.m, rq.p, map[string]any{"yaml": "x", "action": "restart"})
		if code != 403 || !strings.Contains(m["error"].(string), "View scope") {
			t.Errorf("%s %s: %d %v", rq.m, rq.p, code, m)
		}
	}
	// and the kubeconfig can't be read, changed or added to
	managed := us.managedPath(us.byName("viewer").ID)
	for _, rq := range []struct {
		m, p string
		b    any
	}{
		{"POST", "/api/kubeconfig/upload", kcBody()},
		{"POST", "/api/kubeconfig/path", map[string]string{"path": managed}},
		{"GET", "/api/kubeconfig/file?path=" + managed, nil},
		{"PUT", "/api/kubeconfig/file", map[string]string{"path": managed, "yaml": testKubeconfig}},
		{"PUT", "/api/kubeconfig", map[string]any{"paths": []string{}}},
		{"DELETE", "/api/kubeconfig?path=" + managed, nil},
		{"PUT", "/api/access", map[string]any{"ctx": "CTX", "mode": "namespaced", "namespaces": []string{"a"}}},
	} {
		code, m := v.do(rq.m, rq.p, rq.b)
		if code != 403 || !strings.Contains(m["error"].(string), "managed by an admin") {
			t.Errorf("%s %s: %d %v", rq.m, rq.p, code, m)
		}
	}
	if b, _ := os.ReadFile(managed); string(b) != testKubeconfig {
		t.Fatal("managed kubeconfig changed")
	}
	// reads, logs, exec and the tools are not stopped by the gate (they fail later: the cluster is fake)
	for _, p := range []string{"/api/pods?ctx=CTX", "/api/logs?ctx=CTX&ns=a&pod=b", "/api/tools/files/targets?ctx=CTX", "/api/agent/status"} {
		if code, m := v.do("GET", p, nil); code == 403 {
			t.Errorf("GET %s refused: %v", p, m)
		}
	}
	if code, m := v.do("POST", "/api/tools/conntest/preview", map[string]any{"ctx": "CTX"}); code == 403 {
		t.Errorf("conntest refused: %v", m)
	}
	// LampBee won't offer changes
	if _, st := v.do("GET", "/api/agent/status", nil); st["allowChanges"] == true {
		t.Errorf("lampbee allows changes: %v", st)
	}
	// admin pages stay admin-only
	if code, _ := v.do("GET", "/api/users", nil); code != 403 {
		t.Error("operations user lists users")
	}
}

func TestOperationsEditScopeAndUpdate(t *testing.T) {
	ts, us := authServer(t, false)
	a := opsAdmin(t, ts.URL)
	e, u := opsUser(t, a, map[string]any{"username": "editor", "role": "operations", "scopes": []string{"view", "edit"}, "kubeconfig": kcBody()})
	id := u["id"].(string)
	// edit scope: the gate lets the change through to Kubernetes (which is unreachable here)
	if code, m := e.do("POST", "/api/action?ctx=CTX", map[string]any{"group": "apps", "resource": "deployments", "ns": "a", "name": "b", "action": "restart"}); code == 403 {
		t.Fatalf("edit scope refused: %v", m)
	}
	// still no access to the kubeconfig itself
	if code, _ := e.do("POST", "/api/kubeconfig/upload", kcBody()); code != 403 {
		t.Fatal("edit scope may upload kubeconfigs")
	}

	// the admin takes Edit away: applies at the next request, the user stays signed in
	if code, m := a.do("PUT", "/api/users/"+id, map[string]any{"scopes": []string{"view"}}); code != 200 || m["canEdit"] != false {
		t.Fatalf("update scopes: %d %v", code, m)
	}
	if code, m := e.do("POST", "/api/action?ctx=CTX", map[string]any{"action": "restart"}); code != 403 {
		t.Fatalf("after removing edit: %d %v", code, m)
	}
	if code, _ := e.do("GET", "/api/info", nil); code != 200 {
		t.Fatal("signed out by a scope change")
	}
	// replace the kubeconfig: the clusters follow
	two := testKubeconfig + "---\n"
	two = strings.Replace(testKubeconfig, "contexts: [{name: CTX, context: {cluster: c, user: u}}]", "contexts: [{name: CTX, context: {cluster: c, user: u}}, {name: OTHER, context: {cluster: c, user: u}}]", 1)
	if code, m := a.do("PUT", "/api/users/"+id, map[string]any{"kubeconfig": map[string]any{"name": "two", "yaml": two}}); code != 200 || len(m["kubeconfig"].(map[string]any)["contexts"].([]any)) != 2 {
		t.Fatalf("replace: %d %v", code, m)
	}
	if cl := e.list("/api/clusters"); len(cl) != 2 {
		t.Fatalf("clusters after replace: %v", cl)
	}
	// a kubeconfig only goes to Operations users
	_, plain := a.do("POST", "/api/users", map[string]any{"username": "plain", "password": "temp-Pass-123", "role": "user"})
	if code, _ := a.do("PUT", "/api/users/"+plain["id"].(string), map[string]any{"kubeconfig": kcBody()}); code != 400 {
		t.Fatal("kubeconfig given to a regular user")
	}
	// turning a user into Operations needs one
	if code, _ := a.do("PUT", "/api/users/"+plain["id"].(string), map[string]any{"role": "operations"}); code != 400 {
		t.Fatal("operations without kubeconfig")
	}
	if code, m := a.do("PUT", "/api/users/"+plain["id"].(string), map[string]any{"role": "operations", "kubeconfig": kcBody()}); code != 200 || strings.Join(toStrings(m["scopes"]), ",") != "view" {
		t.Fatalf("to operations: %d %v", code, m)
	}
	// Operations → user: the admin's kubeconfig is removed, the clusters go
	if code, m := a.do("PUT", "/api/users/"+id, map[string]any{"role": "user"}); code != 200 || m["scopes"] != nil || m["kubeconfig"] != nil {
		t.Fatalf("to user: %d %v", code, m)
	}
	if fileExists(us.managedPath(id)) {
		t.Fatal("managed kubeconfig left behind")
	}
	if cl := e.list("/api/clusters"); len(cl) != 0 {
		t.Fatalf("clusters after leaving operations: %v", cl)
	}
	if code, _ := e.do("POST", "/api/action?ctx=CTX", map[string]any{"action": "restart"}); code == 403 {
		t.Fatal("regular user refused by the scope gate")
	}
	// bad role
	if code, _ := a.do("PUT", "/api/users/"+id, map[string]any{"role": "root"}); code != 400 {
		t.Fatal("bad role accepted")
	}
	// deleting the user deletes the managed kubeconfig too
	pid := plain["id"].(string)
	if !fileExists(us.managedPath(pid)) {
		t.Fatal("no managed file")
	}
	if code, _ := a.do("DELETE", "/api/users/"+pid, nil); code != 200 || fileExists(filepath.Dir(us.managedPath(pid))) {
		t.Fatal("delete")
	}
}

func TestOperationsUploadedFilesStayApart(t *testing.T) {
	// the uploaded-file routes only reach <user>/kubeconfigs, never the managed folder
	ts, us := authServer(t, false)
	a := opsAdmin(t, ts.URL)
	_, u := opsUser(t, a, map[string]any{"username": "ops2", "role": "operations", "kubeconfig": kcBody()})
	srv := &Server{users: us}
	r, _ := http.NewRequest("GET", "/", nil)
	r = withUser(r, us.byID(u["id"].(string)), "")
	if srv.isUploaded(r, us.managedPath(u["id"].(string))) {
		t.Fatal("managed kubeconfig counts as an upload")
	}
}

func TestManagedConsoleArgs(t *testing.T) {
	for _, l := range []string{"config view --raw", "config view --flatten", "config view --raw=true", "config --raw view"} {
		if checkManagedArgs(strings.Fields(l)) == nil {
			t.Errorf("%q allowed", l)
		}
	}
	for _, l := range []string{"config view", "get pods", "exec p -- cat --raw", "get cm --raw"} {
		if err := checkManagedArgs(strings.Fields(l)); err != nil {
			t.Errorf("%q refused: %v", l, err)
		}
	}
	// a view-only console runs only read commands
	if checkKubectlArgs(strings.Fields("delete pod x"), true) == nil || checkKubectlArgs(strings.Fields("scale deploy x --replicas 0"), true) == nil {
		t.Error("read-only console runs writes")
	}
}

func TestNormScopes(t *testing.T) {
	for in, want := range map[string]string{"": "view", "view": "view", "edit": "view,edit", "view,edit": "view,edit", "x,y": "view", " Edit ": "view,edit"} {
		var l []string
		if in != "" {
			l = strings.Split(in, ",")
		}
		if got := strings.Join(normScopes(l), ","); got != want {
			t.Errorf("%q: %s", in, got)
		}
	}
	u := &User{Role: roleOperations}
	if u.CanEdit() {
		t.Error("operations without scopes can edit")
	}
	if !(&User{Role: roleUser}).CanEdit() || !(&User{Role: roleAdmin}).CanEdit() {
		t.Error("users and admins can edit")
	}
}

func TestWriteFileAtomicStaleTemp(t *testing.T) {
	dir := t.TempDir()
	p := filepath.Join(dir, "sessions.json")
	// a stale, unwritable temp file from an old version doesn't block saving any more
	if err := os.WriteFile(p+".tmp", []byte("old"), 0o400); err != nil {
		t.Fatal(err)
	}
	if err := writeFileAtomic(p, []byte("{}"), 0o600); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(p); string(b) != "{}" {
		t.Fatal(string(b))
	}
	if fi, _ := os.Stat(p); fi.Mode().Perm() != 0o600 {
		t.Fatal(fi.Mode())
	}
	ents, _ := os.ReadDir(dir)
	if len(ents) != 2 { // sessions.json and the old sessions.json.tmp, no new leftovers
		t.Fatalf("left over: %v", ents)
	}
}
