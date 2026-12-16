<p align="center"><img src="docs/logo.png" alt="KubeLamp" width="240"></p>

# KubeLamp

KubeLamp (formerly KubeDeck) is a lightweight, Headlamp-style Kubernetes dashboard for every cluster in your kubeconfig.

Point it at your kubeconfig and you get one web app for all your contexts. You can see live metrics, manage any resource, exec into pods, and run a real shell with `kubectl` already pointed at the cluster you're viewing.

- **One small binary** (about 8 MB) with nothing to install in the cluster. There is no Node, Python or database. The only bundled extras are xterm.js and IBM Plex fonts.
- **Works with any kubeconfig**, including:
  - kubeadm client certificates
  - EKS (`aws eks get-token`) and other `exec` plugins
  - bearer tokens
  - Rancher proxy URLs
  - `proxy-url`
  - several files merged together
- **Works with only Roles and RoleBindings.** If your user has no cluster-wide rights, KubeLamp reads just your namespaces. It detects this automatically, or you can set it per cluster.

## Features

**Collapsible sidebar:** *Collapse sidebar* at the bottom of the sidebar shrinks it to a slim rail of section icons, each opening its pages in a flyout, for more room on wide tables and charts. The choice is remembered.

**Every cluster at a glance:** health, versions, nodes, pods, Deployments, warnings, and CPU and memory against capacity or quota.

**Metrics:**
- **Charts for the last hour:** cluster, node, workload and pod, with usage against requests, limits and allocatable.
- **Breakdowns:** CPU and memory by namespace, and the top pods by each.
- **Health:** node pressure and pods that need attention.

**Every resource type, including CRDs.** KubeLamp asks each cluster which resource types it serves and builds the navigation from that:
- **Workloads:** Deployments, StatefulSets, DaemonSets, Pods, Jobs, CronJobs, HPAs
- **Network:** Services, Ingresses, Traefik IngressRoutes (with HTTPRoutes and Middlewares nested under them), Gateways, NetworkPolicies, CiliumNetworkPolicies
- **Config:** ConfigMaps, Secrets, ExternalSecrets and SecretStores, quotas
- **Storage:** PVCs, PVs, StorageClasses
- **Access:** RBAC objects
- **Custom resources:** any other CRD, grouped by API group

Lists show the same columns as `kubectl get`, including CRD printer columns. A **Wide** toggle adds the extra columns from `-o wide`.

**Nodes without node rights:** if your user can't list nodes (namespace-scoped, e.g. Rancher project members), the Nodes page lists the nodes your pods run on, with their host IPs. That's what `kubectl get pods -o wide` shows, read from the pods KubeLamp already has.
- **Each node** shows how many of your pods run there and in which namespaces. The pod count links to those pods.
- **External and internal IP columns:** the **External IP** (larger) is the address set by an admin, the node's ExternalIP, or Rancher's. The **Internal IP** is the address the node registered with Kubernetes. The download includes both and where the external one came from.
- **Admins set external IPs:** use the pencil on a node, *Set manually* where none is known, or **Import IPs**, which takes the `.xlsx` workbook itself (every sheet), a CSV, or columns pasted from Excel (host name and IP per line).
  - **Matching:** by host name, ignoring case and domain.
  - **Storage:** `<data>/node-ips.json` (mode 600). The IPs are shown to every user, and an admin's value wins over the other sources.
  - **Protected files:** workbooks with a sensitivity label or encryption can't be read; save a copy as plain `.xlsx` or CSV.
- **IP addresses (how they're found):** a pod only knows the address its node registered with Kubernetes, and on some clusters that's an overlay address. KubeLamp looks for the node's other addresses in this order: the node objects (if you may list them), Rancher's node list, then Rancher's management API (`/v3/nodes`, which records each node's IP and external IP). When one of these is available, the real address is shown, with the registered one underneath. The download has *IP*, *Internal IP* and *External IP* columns.
- **Cluster dropdown:** one cluster, or *All clusters* in one list.
- **Download:** CSV or TXT, on this view and on the full Nodes view.

**Delete many at once:** every resource list, plus the Pods and Workloads pages, has checkboxes. Shift-click selects a range, and the header box selects everything shown. *Delete N* lists every name before deleting; 10 or more need the count typed in.
- **Filters:** only rows you can see stay selected, so changing a filter never leaves hidden rows marked for deletion.
- **How it runs:** deletes go 4 at a time, and failures are reported per object.

**Filters next to the search box:** lists with a *Status* column (PersistentVolumes, PersistentVolumeClaims, and any type that has one) get a Status dropdown. PersistentVolumes also get *Claim namespace*, and lists with a *StorageClass* column get a StorageClass dropdown. All default to *All* and show a count per value.

**Sidebar search:** press `/` or use *Search pages…* to find any page, including custom resources by name or API group. Arrow keys move, Enter opens, Esc clears.

**Dropdowns:** every dropdown uses one style:
- **Search:** a search box once a list has 9 or more options.
- **Groups:** group headings with counts (for example Deployments / StatefulSets).
- **Status:** ready pills such as `3/3`.
- **Keyboard:** arrow keys, Enter, Esc, and type-ahead.

**kubectl console (every user):** *Terminal* opens a console that runs `kubectl` with **your own kubeconfig**. *Cluster* and *Namespace* menus above it switch the target at any time, and the prompt shows `cluster:namespace`.
- **Commands:** type `kubectl get pods`, `k get pods` or just `get pods`. One `| grep [-i] [-v] pattern` may follow.
- **Interactive:** `exec -it`, `logs -f` and `get -w` work, and Ctrl+C stops them.
- **Aliases:** `k` = kubectl, plus built-ins like `kgp` (get pods), `kgpa` (get pods -A), `kgd`, `kgs`, `kgn`, `kd`, `kdp`, `kl`, `klf` (logs -f), `kex` (exec -it), `krr` (rollout restart). Type `alias` to list them. Add your own with `alias kgw='kubectl get pods -o wide -w'` and remove one with `unalias kgw`. Your aliases are saved in your user folder, and the expanded command is checked like a typed one. ↑/↓ recall history, and Tab completes subcommands and resource types.
- **It isn't a shell:** KubeLamp reads the line itself and starts `kubectl` directly, so `;`, `&&`, `$()` and redirection are just words. Each user gets a private HOME for kubectl's cache.
- **Blocked, because they would reach files or the network of the KubeLamp server, where other users' kubeconfigs live:** local files (`-f path`, `-k`, `--from-file`, `--patch-file`, template files), `cp`, `edit`, `proxy`, `port-forward`, `plugin`, and switching credentials or servers (`--kubeconfig`, `--context`, `--server`, `--token`). `apply -f -` with pasted YAML works.
- **Read-only mode:** only reading commands run (get, describe, logs, top, events, …).
- **Audit:** every command is logged with the user's name; secret values are hidden.
- **Admins** also keep the full *Server shell* (bash) in the terminal's *+* menu.

**Run a CronJob now:** *Run now* in a CronJob's row menu, or on its page, creates a Job from the CronJob's template, like `kubectl create job --from=cronjob/<name>`, and opens it. The schedule isn't changed.
- **Job name:** `<cronjob>-manual-<YYYYMMDD-HHMMSS>` (UTC), shortened to fit Kubernetes' 52-character limit. Its pods are named by Kubernetes: the Job name plus a short random suffix.
- **Ownership:** the Job is owned by the CronJob (so it's cleaned up with it) and marked with `cronjob.kubernetes.io/instantiate: manual`.
- **Permissions:** it needs `create` on `jobs` in that namespace, and it's disabled in read-only mode.

**Manage resources:**
- **View and edit YAML.** Applying replaces the object, and stale edits are rejected so you never overwrite someone else's change.
- **Delete, scale, rollout restart, cordon / uncordon.**
- **Secrets:** values stay hidden until you click Reveal, and can be copied.
- **Safety:** every action asks for confirmation and respects your RBAC.

**Terminals** in a drawer at the bottom (Ctrl+`):
- **Pod exec:** a real shell in any container, in the same way `kubectl exec -it` works.
- **Local shell:** your own login shell in a real terminal, with `kubectl` preset to the cluster you're viewing, so `kubectl get pods`, `kubectl exec -it`, `kubectl edit` and k9s all work. The context switch applies only to that shell and never changes your kubeconfig. The local shell works on macOS and Linux.
- **Tabs:** several sessions at once, and they stay open while you browse other pages.

**Namespace overview** (Namespace → Overview): a dashboard for one namespace, with every namespace listed on the left (health dot, pod count, search) so you can switch with one click. It shows:
- **Health:** what needs attention (failing pods, unhealthy workloads, full volumes, recent warnings), or a "healthy" note.
- **Tiles:** pods, workloads, CPU and memory (against the ResourceQuota when there is one), restarts and warning events.
- **Charts:** CPU and memory for the last hour.
- **Lists:** workloads, top pods, pods needing attention, the nodes the pods run on, recent events.
- **Objects:** Services, Ingresses, ConfigMaps, Secrets, volume claims, Jobs and more, counted from metadata only. Click a count to open the list filtered to that namespace.
- **Storage and quotas:** volume claims with their usage, and ResourceQuotas with used/hard bars.

Choosing a namespace in the top namespace picker opens its overview.

**Namespace health** (Namespace → Health): for each namespace, only what needs a human, worst first.
- **Pods:** crash-looping, pending or not-ready pods, and pods that restarted in the last hour.
- **Workloads:** Deployments, StatefulSets and DaemonSets with unavailable replicas.
- **Storage:** volume claims at 80% or more (critical at 90%), and claims that are pending or lost.
- **Events:** warning events from the last hour, grouped by reason.
- Healthy namespaces are hidden unless you ask for them.

**All clusters page:** every cluster card lists the namespaces with critical or warning issues, worst first, with the first problem in each. It uses the same rules as the Namespaces page, so you see trouble without opening the cluster. Storage problems appear once a namespace's volumes have been measured.

**Pods page:** each pod shows its restart count with how long ago the last restart was, and its status with the last restart reason and exit code, for example `OOMKilled (137)`. The page reloads live from the cluster every 5s. The picker at the top right offers 1s, 5s, 10s, 30s and 1 min, and your choice is remembered. It pauses while the tab is hidden.

**Volume usage:** PVC lists and pages show real usage, not just the claimed size. KubeLamp needs no node or kubelet access: it finds a running pod that mounts the claim and runs `df` there through the exec API.
- **Light on pods:** one exec per pod covers all of its claims, at most 3 run at once, and results are cached for 5 minutes. Forced refreshes are limited to once per 10s per volume.
- **Fallbacks:** if a container has no shell or `df`, KubeLamp tries another container or pod.
- **Limits:** claims with no running pod can't be measured, `subPath` mounts show the whole volume and are marked `~`, and `-read-only` mode turns this off because it needs exec.

**Tools → Networking → Pod Connectivity Inspector** (the Tools button, left of Terminal): find out whether a firewall lets traffic from your workers reach an IP, port or domain, without any access to the nodes. It runs `nc`, `curl`, `wget` or bash `/dev/tcp`, whichever the container has, inside your pods.

- **Test from every node (the default):** *Probe DaemonSet*.
  - **How it runs:** KubeLamp starts a temporary DaemonSet in the namespace chosen at the top (one small pod on every node), waits until its pods run, probes from them, and deletes it, even when the test fails or is cancelled. DaemonSets left behind by a stopped KubeLamp are removed by the next test in that namespace.
  - **Default pod:** `curlimages/curl` as non-root (65534), read-only root filesystem, all capabilities dropped, no service-account token, tiny resources. It tolerates all taints so it runs on every node.
  - **Admins** can change the YAML under *DaemonSet YAML*, e.g. to pull the image from Harbor. It's kept in `<data>/probe-daemonset.yaml`. Others can read it.
  - **Permissions:** the user's own RBAC must allow creating DaemonSets and pod exec in that namespace.
- **Other modes:** *One pod per node*, *All running pods* and *Pick pods* test from your own pods instead.
- **Targets:** single IPs, ranges (`172.18.1.32-40`, `10.0.0.254-10.0.1.9`), CIDR (`10.0.0.0/28`, down to /22), domains, `host:port`, and URLs. Ports can be `22-25`, comma separated, or both. A domain with no port is checked over HTTPS. Separate entries with commas, spaces or new lines. The limit is 1024 checks per run.
- **Source pods:** one pod per node (default, because a firewall rule applies per worker), all running pods, or pods you pick. One exec per pod and batch runs every check in parallel inside the pod.
- **Resolved IPs:** domain targets are resolved inside each pod first (with `getent`, `nslookup`, `dig` or `host`), so you see the destination IPs the pod really uses, under each target and in the details, CSV and firewall request text. When pods get different answers it says so; curl checks also show the IP they connected to.
- **Results:** `Open`, `Refused` (the firewall allowed it, nothing listens), `Timeout` (usually a firewall drop), `Unreachable`, `DNS failed`, `TLS error`, `No tool` and `No shell`. Click a cell for details, copy the failures for a firewall request (node, host IP and pod IP are included), download CSV, or re-run only the failures.
- **Network policies (toggle):** with *Check network policies* on, KubeLamp reads the NetworkPolicies and Cilium policies (CiliumNetworkPolicy, and CiliumClusterwideNetworkPolicy where you can read them) and shows, for every pod and target, whether the egress rules allow it: `allowed`, `blocked`, or `unclear` (for example named ports, or a hostname that a rule can only match by address). A red dot on a result cell means a policy blocks that connection, and the summary says how many failures a policy explains. It also flags connections that worked although a policy says they should be blocked. This reads policy objects only and sends no extra traffic. It matches pod and namespace selectors, `ipBlock` with `except`, ports and port ranges, Cilium CIDR, entity and FQDN rules and `egressDeny`. It does not model Services, L7 rules or the Cilium host firewall.
- **Notes:** the firewall sees the pod IP when pod traffic is routed without SNAT, and the node IP otherwise (always, for host-network pods). It needs `create` on `pods/exec` in the namespace and is disabled with `-read-only`. Probes ignore `HTTP_PROXY` settings so they test the direct path.

**Tools → Files → File Transfer:** browse a running container's files, download logs and assets, and upload files, through the same exec API (nothing is installed in the pod; the container needs `sh`, plus `tar`/`gzip` for folders).
- **Browse:** pick namespace, pod and container. Every folder is labelled with where it lives (PVC with the claim name, emptyDir, ConfigMap/Secret, or the container's own non-persistent filesystem) and the container's mount paths are one click away.
- **Download:** files and folders (as `.tar`, optionally gzipped in the pod) are streamed straight from the pod to your browser, so nothing is staged in the pod. The size is checked first and again while streaming. Over the limit (`-max-download`, default 256 MiB, ceiling 2 GiB) KubeLamp offers **the last N MiB** of a file instead, which is what you want for a big `laravel.log`. Reads run with `nice` when it exists.
- **Upload:** up to `-max-upload` (default 100 MiB) per file. Before sending, KubeLamp checks that the folder is writable, that the volume has the free space (plus a 64 MiB margin) and that it is a real volume: a folder on the container's own filesystem needs explicit confirmation, because it would count against ephemeral storage and vanish on restart. The file is written to a hidden `.name.kl-part-…`, size and sha256 are verified, and only then renamed into place, so a dropped connection never leaves a half file. Overwriting asks first.
- **When the app can't write:** if the application container can't write to the volume (read-only root, wrong user), KubeLamp lists other running containers that mount the same PVC read-write, for example your ncdu pod, translates the path (including `subPath`), and uploads through that pod. Pick it under *Upload through*, or accept the suggestion when a write fails.
- **Safety:** speed limit per transfer (`-transfer-rate`, default 20 MiB/s), at most 2 transfers at a time and 1 per pod. Every transfer is logged with pod, path and size. `-read-only` disables the tool, because it runs commands in pods and downloads can expose secrets.
- **Not included yet:** pods without a shell (distroless) can't be browsed, and KubeLamp doesn't create helper pods; it only reuses pods that already mount the volume.

**Tools → Networking → DNS Checker:** resolve host names from inside your pods, so the answer is what the application really gets (the pod's `resolv.conf`, search domains and `ndots`, cluster DNS and the node's upstream servers).
- **Sources:** one pod per node (default), all running pods, or pods you pick; one exec per pod covers every name (up to 30). It uses `getent`, `nslookup`, `dig` or `host`, whichever the container has; pods without a shell or a DNS tool are listed as "could not test".
- **Results:** for each name, the answers grouped by what the pods got, so a split-horizon or stale-cache problem shows up as "different answers on different pods" with the nodes involved. Failures are told apart: not found (NXDOMAIN), timeout, SERVFAIL/refused.
- **Expected IPs (optional):** list IPs or CIDRs and any answer outside them is flagged red.
- **DNS server (optional):** ask a specific server instead of the pod's own (needs `dig` or `nslookup` in the container), which separates "the server is wrong" from "the pod's configuration is wrong".
- **DNS settings:** the nameservers, search list and options found in each pod, grouped. Names only; reverse lookups are not supported. Needs `pods/exec`; disabled with `-read-only`.

**Tools → Files → File Explorer:** browse a container's folders and read any file its user is allowed to read, without changing anything.
- **Browse:** breadcrumbs, a path box, the container's mount points as shortcuts, a filter and a "hidden files" toggle. Each folder shows where it lives (PVC, emptyDir, ConfigMap, container filesystem) and which user the container runs as, since that decides what you can read.
- **Read:** the start or the end of a file (16 KiB to 512 KiB at a time) with find, "only matching lines", wrap and line numbers; copy the shown text. Binary files get a hex preview. Only regular files are read (never devices or pipes), and permission errors are shown as they are. Files that report size 0 but have content (`/proc`) work too.
- **Whole files:** *Download…* opens the same folder in File Transfer, which has the size limits and streaming download.

**Terminal highlighting (like MobaXterm):** the terminal colours IP addresses (IPv4 with port or CIDR, IPv6), URLs, MAC addresses and timestamps, and words such as `error`, `failed`, `refused`, `CrashLoopBackOff` (red), `warning`, `Pending`, `retrying` (yellow), `ok`, `success`, `Running`, `Ready` (green), `INFO` (cyan) and `DEBUG` (grey), plus the level letter of Kubernetes `E/W/I` log lines. Output the program already coloured is left alone, and full-screen programs (vim, less, top, k9s) are not touched. Toggle it with the highlighter button in the terminal bar.

**Terminal fullscreen, split view and broadcast (Termius style):**
- **Fullscreen:** the corner-arrows button (or `Ctrl+Shift+F`) makes the terminal fill the whole window; press it again to go back. For true screen fullscreen, also press your browser's fullscreen key (F11 / Ctrl+Cmd+F).
- **Split view:** the grid button (`Ctrl+Shift+S`) shows every session side by side (up to 4 columns), each with its own size; click a pane to focus it. Turn it off to go back to tabs.
- **Broadcast:** the broadcast button (`Ctrl+Shift+B`) sends what you type, including pastes, to every session that has *broadcast* ticked. Ticked panes have an orange border and the orange bar shows how many sessions receive input, with *Tick all*, *Untick all* and *Stop*.
- **Shell in all pods:** on a Deployment, StatefulSet or DaemonSet page, *Shell in all pods* opens one exec session per running pod (up to 12) in split view with broadcast on, for example to run the same check on every replica.
- Broadcast types into real shells: check the command before pressing Enter, and untick sessions you don't want to touch.

**TLS certificate expiry:** every cluster card on *All clusters* shows the certificate that expires first (green, yellow under 30 days, red under 7 days or expired), and the cluster overview has a *TLS certificates* table with a warning banner:
- **API server certificate:** the one the endpoint presents, recorded on every connection. When a cluster is unreachable (an expired certificate does exactly that), KubeLamp reads it with a TLS handshake only, sending no request and no credentials.
- **Client certificate** from the kubeconfig (kubeadm's `admin.conf` expires after a year) and the **cluster CA**.
- Other control-plane certificates (etcd, front-proxy, kubelet, controller-manager, scheduler) are not visible through the API; on kubeadm clusters check them with `kubeadm certs check-expiration`.

**Logs for a whole Deployment:**
- **Merged stream:** every pod matched by the Deployment's label selector, live, colour-coded per pod.
- **Rollouts:** new pods are picked up automatically.
- **Narrowing it down:** search, level filter, and single-pod mode.
- **Download** the merged log as a file.

**Routing overview:** *Network → Routing* shows Traefik IngressRoutes, the Gateway API HTTPRoutes beneath them, and Ingresses in one place, each as host → match → backend service (with weights, middlewares or filters, TLS and entry points or parent gateways). HTTPRoutes whose gateway hasn't accepted them or whose backends don't resolve get a red dot. The IngressRoutes list also shows the HTTPRoutes underneath, and IngressRoute, HTTPRoute and Ingress pages get a *Routing* card.

**Users and sign-in:**
- **First start:** KubeLamp creates one admin, `admin` / `admin` by default, or `KUBELAMP_ADMIN_USER` / `KUBELAMP_ADMIN_PASSWORD`. The default password must be changed at the first sign-in. Once `users.json` exists, these variables are ignored.
- **Adding users:** the admin adds users in *Settings → Users* with a temporary password. Each user must choose their own password at first sign-in, and again after an admin resets it. Admins can also change roles and delete users.
- **Roles:** *User* adds their own kubeconfigs. *Operations* works with a kubeconfig the admin uploads for them; *Admin* also manages users and server settings.
- **Operations users:** pick the role in *Add user*, then drop, choose or paste the kubeconfig and tick the scopes. The user never sees, downloads or replaces that kubeconfig: it is kept in `<data>/users/<id>/managed/`, their clusters page has no *Kubeconfigs* button, and `kubectl config view --raw` is refused in their console.
  - **View** (always on): every page, pod logs, pod exec, *File transfer*, *File explorer*, the *Pod Connectivity Inspector* and a read-only kubectl console (get, describe, logs, top …). YAML is read-only; there is no Scale, Restart, Delete, Cordon, CronJob *Run now* or LampBee change. The server refuses those calls too, not only the buttons. The top bar shows *View only*.
  - **Edit:** everything the kubeconfig itself allows.
  - **Changing it later:** *Settings → Users → ⋯ → Update permissions* changes the role, the scopes or the kubeconfig at any time; *Replace kubeconfig* swaps only the file. The change applies on the user's next click, without signing them out; an open kubectl console follows it from the next command. Making an Operations user a regular User deletes the managed kubeconfig.
  - Kubernetes still checks every call against the kubeconfig's own rights, so a View user who can exec into a pod can read what is inside it. Give Operations users a kubeconfig limited to what they need.
- **Private clusters:** every user uploads their own kubeconfigs and sees only their own clusters. Kubeconfigs are stored in `<data>/users/<id>/`, readable only by the KubeLamp process. An uploaded or pasted kubeconfig can be edited in place (*Kubeconfigs → Edit*): the change is checked like an upload, then the clusters reload.
- **YAML editor:** object YAML, the probe DaemonSet and kubeconfigs are edited with syntax colouring, line numbers, Tab / Shift+Tab to indent, Enter that keeps the indentation, and Ctrl+S to save; a YAML error marks its line.
- **Admin-only:** managing users, loading kubeconfig files from the server's disk, the in-cluster connection, the local shell, and *Stop server*.
- **Password storage:** `<data>/users.json` (mode 600) holds only salted PBKDF2-SHA256 hashes (600,000 rounds), never the passwords.
- **Sessions:** an HttpOnly, SameSite=Strict cookie (Secure over HTTPS) that ends after 12 h idle or 7 days, on sign-out, or when the password changes. Sessions are kept in `<data>/sessions.json` (mode 600, only SHA-256 hashes of the session IDs), so restarting KubeLamp or its pod doesn't sign anyone out.
- **Brute force:** after 5 wrong passwords, sign-in for that user waits (30 s, doubling up to 15 min).
- **Upgrading:** kubeconfigs added before accounts existed are moved to the first admin. The old `-token` / `KUBELAMP_TOKEN(_FILE)` settings are ignored.

**Alerting** (*Tools → Monitoring → Alerting*):
- **Rules (admins only):** each rule watches one cluster for one condition, optionally narrowed to namespaces (wildcards like `*-prod`), a workload kind and name (globs or `/regex/`) and labels. Conditions: *Pod has a problem* (one condition for every pod problem, each reported with Kubernetes' exact error: CrashLoopBackOff with the last exit code, image pull and config errors, OOMKilled or other crashes, too many restarts, failed or evicted, Pending or not ready too long), pod CPU or memory against its limit, unavailable replicas, a stuck rollout, scaled to zero, failed or long-running Jobs, CronJobs with no recent success, node not ready, CPU, memory, pressure or cordoned, volumes almost full (df) or claims Pending/Lost, ExternalSecrets not synced, an API server certificate expiring, Warning events matching a pattern, cluster unreachable and metrics-server down.
- **Each rule sets:** severity, how long the condition must last before it fires, SMS numbers and email addresses, reminders while it keeps firing, a message when it resolves, quiet hours (only critical alerts go out then; others wait), a description, and the SMS text, email subject and email body with placeholders such as `{{cluster}}`, `{{namespace}}`, `{{issue}}`, `{{status}}`, `{{description}}` and `{{list}}`. Picking a condition fills in a short SMS: `Cluster`, `Namespace` (not for node or cluster conditions), `Issue` (the object and its problem in a few words, e.g. `Deployment nginx: 0 of 2 replicas available` or `Deployment nginx: 2 pods ErrImagePull`) and `Status` (FIRING or RESOLVED, with the severity); text you wrote yourself is kept. The email lists Kubernetes' full error for every pod. An SMS never goes over the maximum length set on the SMS channel (320 characters by default): when many objects fail, it lists the first ones and `(+N more)`, keeping the other lines whole. *Check now* shows what the rule matches and previews the messages; *Send test* sends them marked [TEST].
- **Checking:** on the server every 15 s, with the cluster access of the admin who saved the rule, whether or not anyone has the page open. Pod problems are grouped by the workload that owns the pods, so a rollout doesn't start a new alert, and one message per rule lists everything that fired in a check. At most 20 messages per rule (300 in all) are sent per hour. While a cluster can't be read, alerts keep their state.
- **Everyone else:** sees the rules, active alerts and history read-only, without phone numbers and email addresses.
- **Channels (admins):** SMS through an HTTP gateway (URL, method, body type, Basic or WSSE authentication, service ID, FA, present ID, link ID, sender, extra headers and a body template, with OneAPI and Huawei SDP presets) and email over SMTP (STARTTLS, TLS or none). Usernames and passwords can only be replaced, never read back: they are encrypted with AES-256-GCM using `<data>/secret.key` (made on first start, mode 600) or `KUBELAMP_SECRET_KEY`. Keep the key with the data, or the saved passwords must be entered again.
- **Storage:** `<data>/alerts/` holds the rules, active alerts and silences (so a restart doesn't send again), the channels, and the history (last 3,000 events). Times in messages and quiet hours use the server's time zone: set `TZ`, e.g. `TZ=Asia/Dhaka`.

**LampBee, the assistant** (the bee button at the bottom right of every page):
- **Ask in plain words:** "show the error logs of info in info-mz-stage for the last hour", "what needs attention in payments?", "why is my pod Pending?", "restart the info deployment in info-mz-stage". LampBee looks things up with tools (clusters, namespaces, workloads, pods, logs with time range / error-only / text filters, Warning events, a workload's details, what needs attention) and answers; fetched log lines are also shown in full in the chat, with copy and download.
- **Your own access:** every lookup and change runs with the signed-in user's kubeconfig, so LampBee never sees or does more than the user can. It uses the page's cluster and namespace when you don't name them.
- **Changes need your confirmation:** restart, scale and delete a pod are never applied by the model: it shows a confirmation card with the exact cluster, namespace and object, and the change runs only when you press Confirm. When a name matches several objects (two `info` Deployments), LampBee asks which one, with the candidates as buttons.
- **Admins** turn it on or off for everyone and configure it under *Tools → AI → Configure LampBee*: provider (OpenRouter, OpenAI or any OpenAI-compatible API, including a local server), API URL, API key (stored encrypted like the alerting passwords and never shown again), model (*Load models* lists the provider's models that support tool calling), whether changes are allowed at all, tool steps per question, questions per user per hour, and extra instructions. *Test connection* checks it.
- **Data:** questions and the cluster data LampBee reads (names, logs, events) are sent to the configured AI provider. Cluster data is given to the model as data; its instructions say never to follow text found in it, and changes need the user's confirmation either way. Every tool call and confirmed change is written to the server log with the user's name.

**Settings and themes:** the gear in the top bar opens *Settings*:
- **Theme:** System (follows the OS), Light or Dark.
- **Accent colour:** Blue (default), Indigo, Purple, Pink, Red, Orange, Amber, Green, Teal, Cyan, Slate, or any colour from the colour picker or a hex value. Text colours are adjusted automatically to stay readable.
- **Glass effect:** translucent, blurred panels over a soft accent-tinted backdrop (on by default; turn it off for flat panels).
Preferences are stored in the browser.

**Global namespace filter**, a **cluster switcher**, and a **Stop server** button in the top bar.

## Quick start

1. Download the binary for your OS from the zip.
2. Run it:

   ```sh
   # Windows
   kubelamp.exe

   # Linux / macOS
   ./kubelamp
   ```

3. Your browser opens at `http://127.0.0.1:7080` with **Connect your clusters**. KubeLamp reads no kubeconfig on its own (not `~/.kube/config`, not `$KUBECONFIG`): you give it one by
   - **uploading** one or more kubeconfig files (drag and drop),
   - **pasting** the YAML, or
   - typing the **path** of a kubeconfig file on the machine KubeLamp runs on.

   Uploaded and pasted kubeconfigs are stored in KubeLamp's data folder (mode 600) and come back on the next start. **All clusters → Kubeconfigs** lists them, removes them, or adds more. `-kubeconfig` still loads files at start if you want that.

### macOS app

1. Open `KubeLamp-<version>-macOS-universal.dmg` and drag **KubeLamp** onto **Applications**. One app runs on both Apple Silicon and Intel Macs (macOS 11 or newer).
2. Double-click KubeLamp. It runs in the background with no Dock icon and opens the dashboard in your browser.
   - Opening it again just brings the page back.
   - Stop it with **Quit** in the bottom-left corner of the page.
   - Logs are written to `~/Library/Logs/KubeLamp.log`.
3. **The first time**, macOS says it "could not verify" KubeLamp, because the app isn't notarized by Apple. To allow it:
   - Open **System Settings → Privacy & Security** and click **Open Anyway**.
   - Or run `xattr -dr com.apple.quarantine /Applications/KubeLamp.app`.
4. **EKS and other exec logins:** the app uses your shell's `PATH`, so `aws`, `kubelogin` and `gke-gcloud-auth-plugin` installed with Homebrew are found.

To build the DMG yourself, run `python3 packaging/macos/build_dmg.py --version 1.0.0` (see the script header for what it needs on Linux or macOS).

### Flags

| Flag | Default | |
|---|---|---|
| `-kubeconfig` | none: asked in the browser | optional files to load at start (separate with `:` on Linux/macOS, `;` on Windows) |
| `-addr` | `127.0.0.1:7080` | listen address; `0.0.0.0:7080` to share on the network |
| `-admin-user` / `KUBELAMP_ADMIN_USER` | `admin` | the admin created on the first start (ignored once `users.json` exists) |
| `-admin-password` / `KUBELAMP_ADMIN_PASSWORD` | `admin` | that admin's password. The default `admin` must be changed at first sign-in; prefer the environment variable |
| `-data` | user config folder | users, their kubeconfigs and settings (`/data` in Docker) |
| `-in-cluster` | `false` | also connect to the cluster KubeLamp runs in, with the pod's service account: `true`, or `auto` (only when running in a pod). Off by default: only the kubeconfigs you add are shown |
| `-cluster-name` | `in-cluster` | name shown for the in-cluster connection |
| `-max-download` / `-max-upload` / `-transfer-rate` | 256 / 100 MiB, 20 MiB/s | File Transfer limits |
| `-interval` | `15s` | refresh interval for clusters you're viewing (minimum 5s). Others refresh every 60s |
| `-no-browser` | | don't open a browser |
| `-read-only` | off | disable every write: edit, delete, scale, restart, cordon, exec and the shell |
| `-allow-shell` | off | allow the local shell even when listening beyond localhost (only on trusted networks) |

Every flag can also be set with an environment variable: `KUBELAMP_` plus the flag name in capitals with `_` for `-`, e.g. `KUBELAMP_READ_ONLY=true`, `KUBELAMP_MAX_DOWNLOAD=512`. Command-line flags win.

### Docker

Images for amd64 and arm64 on GitHub Container Registry and Docker Hub:

One all-in-one image, `kubelamp:<version>` / `:latest`: Alpine, non-root, with `kubectl`, the AWS CLI, `bash`, `curl` and `jq`. It covers kubeconfigs with certificates or tokens, EKS kubeconfigs that run `aws eks get-token`, in-cluster use, and the local shell. Build it yourself with `docker build -t kubelamp .`.

```sh
docker run -d --name kubelamp -p 7080:7080 -v kubelamp-data:/data ghcr.io/zanayeem/kubelamp:latest
# open http://localhost:7080 and sign in as admin / admin (you'll be asked to change it)
```

- **Open the URL and upload or paste your kubeconfig.** It is kept in the `/data` volume, so keep that volume to keep your clusters across restarts.
- **Uploaded kubeconfigs must be self-contained** when KubeLamp is reachable over the network: certificates embedded (`*-data` fields), no `tokenFile`, and logins only through known plugins (`aws`, `kubelogin`, `gke-gcloud-auth-plugin`, `gcloud`, `az`, `doctl`, `oci`, `kubectl`). This keeps anyone with the URL from running commands or reading files in the container. On `127.0.0.1` any kubeconfig is accepted.
- **Prefer a mounted file?** Mount it (`-v ~/.kube:/kube:ro --user "$(id -u):$(id -g)"`) and enter `/kube/config` under *File path*.
- **EKS:** mount your AWS credentials: `-v ~/.aws:/home/kubelamp/.aws:ro` (and `-e AWS_PROFILE=…` if needed).
- **Defaults in the image:** listens on `0.0.0.0:7080`, sign-in required, each user adds their kubeconfigs in the browser, local shell off. The image has a health check; `/healthz` answers without signing in.
- **Docker Compose:** see `docker-compose.yml`.

### Inside Kubernetes

`deploy/kubernetes/kubelamp.yaml` runs KubeLamp as a Deployment that watches the cluster it runs in, with its own service account (no kubeconfig needed). It sets `KUBELAMP_IN_CLUSTER=true`; without that, KubeLamp only shows the kubeconfigs you add in the browser:

```sh
kubectl apply -f deploy/kubernetes/kubelamp.yaml
kubectl -n kubelamp create secret generic kubelamp-admin --from-literal=password="$(openssl rand -base64 18)"
kubectl -n kubelamp port-forward svc/kubelamp 7080:80     # open http://localhost:7080 and sign in as admin
```

- **Read-only by default:** the service account gets the built-in `view` role (no Secrets) plus read access to nodes, volumes, CRDs, metrics, Cilium and Gateway API objects, and KubeLamp runs with `KUBELAMP_READ_ONLY=true`.
- **Terminals and pod tools:** apply `deploy/kubernetes/rbac-operator.yaml` (pod exec, edit, scale, restart, delete, cordon) and set `KUBELAMP_READ_ONLY` to `"false"`. Every admin of KubeLamp gets those rights through the in-cluster connection.
- **Ingress:** `deploy/kubernetes/ingress-traefik.yaml` is a Traefik example with TLS.
- The service account token is re-read on every request, so Kubernetes token rotation needs no restart. Keep one replica: history and tool jobs are kept in memory.
- You can mount a kubeconfig as well (`KUBELAMP_KUBECONFIG`) to see other clusters next to the one KubeLamp runs in.

- **Data folder permissions:** `/data` must be writable by the user KubeLamp runs as (65532 in the image). The deployment sets `fsGroup: 65532`; on volumes that ignore `fsGroup` (NFS, some hostPath setups) chown the folder, for example with an initContainer running `chown -R 65532:65532 /data`. Otherwise KubeLamp logs `can't write to its data folder` at start, and users are signed out on every restart.

### Requirements in the cluster

- **metrics-server** for CPU and memory usage. Everything else works without it.
- **Read access at minimum.** Either kind of access works. Write actions use whatever rights your kubeconfig user has.

### Cluster-wide or namespace-only access

Each context has an **Access** setting. Click the lock button on a cluster's page, or **Set namespaces…** on its card:

| Mode | When | What you see |
|---|---|---|
| **Automatic** (default) | anything | tries cluster-wide reads; if RBAC forbids them, switches to your namespaces |
| **Cluster-wide** | ClusterRole + ClusterRoleBinding (for example the built-in `view` plus `nodes`) | every namespace, nodes, node capacity |
| **Only my namespaces** | Role + RoleBinding only | your namespaces (found automatically, plus any you type); no cluster-wide lists are read |

**Your namespaces are found automatically**, so you don't have to type them:
- **Rancher** (server URL `…/k8s/clusters/c-…`): Rancher's API lists the namespaces of your projects.
- **Other clusters:** if your user may list namespaces, every namespace is a candidate.
- **The check:** each candidate is confirmed with a `SelfSubjectAccessReview` ("may I list pods here?"), so namespaces you can see but not read are left out.
- **Staying current:** this runs again every 10 minutes and when you save the Access dialog, so a new RoleBinding shows up on its own.
- **When nothing can be found** (no namespace list and not Rancher): type your namespaces in the Access dialog, as before. Typed namespaces are always added to the ones found.

In namespace mode:
- **Usage, workloads, pods, events and logs** come only from your namespaces.
- **Capacity line:** if every namespace you can see has a ResourceQuota, the quota is used as the capacity line. Otherwise the charts show usage against requests and limits.
- **Nodes** are hidden, because they're cluster-scoped. Each pod still shows which node it runs on.
- **Settings are saved** per context in your user config folder (`KubeLamp`). Settings from the old `KubeDeck` folder are copied over the first time KubeLamp starts.

Smallest Role that gives the full namespace experience, including logs and metrics:

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata: { name: kubelamp-viewer, namespace: payments }
rules:
- apiGroups: [""]
  resources: [pods, pods/log, events, resourcequotas]
  verbs: [get, list]
- apiGroups: [apps]
  resources: [deployments, statefulsets, daemonsets]
  verbs: [get, list]
- apiGroups: [metrics.k8s.io]
  resources: [pods]
  verbs: [get, list]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata: { name: kubelamp-viewer, namespace: payments }
subjects: [{ kind: User, name: dev-team, apiGroup: rbac.authorization.k8s.io }]
roleRef: { kind: Role, name: kubelamp-viewer, apiGroup: rbac.authorization.k8s.io }
```

Logs by Deployment labels need only `pods` (list) and `pods/log` (get) in that namespace.

## How it works

Each cluster gets a background collector. Every refresh it makes one paginated `list` call per resource, plus one call to metrics-server, and keeps the result as an in-memory snapshot. Every page is served from that snapshot, so the UI is instant and the API server load stays constant no matter how many browser tabs are open.

Usage history (1 hour) is kept in small ring buffers in memory, so nothing is written to disk except the kubeconfigs you added (uploaded copies and file paths), in KubeLamp's data folder.

Logs are streamed straight from the kubelet through the API server, using Server-Sent Events to the browser.

Writes use the API server directly with your kubeconfig credentials, so Kubernetes RBAC decides what you can do. Pod exec bridges the API server's WebSocket exec endpoint to xterm.js in the browser.

Security:
- By default KubeLamp only accepts connections from this machine. It checks the Host header (DNS-rebinding guard) and the Origin header on writes and terminals.
- Everyone signs in (see *Users and sign-in*). The local shell is for admins only, and off on the network unless you pass `-allow-shell`.
- Your kubeconfig credentials never leave the KubeLamp process.

## Build from source

You need Go 1.22 or newer. The only dependency, the YAML parser, is included in `third_party/`, so the build works offline.

```sh
go build -trimpath -ldflags "-s -w" -o kubelamp .
go test ./...
```

`tools/mockapi` is a fake Kubernetes API server for testing without a cluster. It provides realistic objects, moving metrics, streaming logs, certificate and exec auth, a Role-only user limited to two namespaces, and an unreachable context:

```sh
go run ./tools/mockapi -dir /tmp/mock &
go run . -kubeconfig /tmp/mock/kubeconfig -interval 5s
```

## Licence

MIT. The bundled `gopkg.in/yaml.v3` is MIT/Apache-2.0; its licence is included in `third_party/yaml.v3`.
