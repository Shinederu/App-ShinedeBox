<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from "vue";
import { Box, Check, Copy, Download, File, Folder, LogOut, RefreshCw, RotateCcw, Search, Trash2, Upload, X } from "@lucide/vue";
import { ApiError, auth, exceedsFileLimit, maxFileSizeGo, request, transfer, type Item, type Session, type Share, type Stats } from "./box";
import { forget, type Transfer } from "./resume";
import { AuthField, AuthForm, createAuthSession, useAuthForm } from "@shinederu/auth-vue";

const publicToken = new URLSearchParams(location.search).get("share") ?? location.pathname.match(/^\/s\/([a-f0-9]{40})(?:\/|$)/i)?.[1];
const session = ref<Session>(), publicShare = ref<Share>(), stats = ref<Stats>();
const files = shallowRef<Item[]>([]), shares = shallowRef<Share[]>([]), jobs = ref<Transfer[]>([]);
const busy = ref(false), sending = ref(false), loading = ref(true), trash = ref(false);
const notice = ref(""), filter = ref(""), sort = ref("recent");
const { username, password, login: signIn } = useAuthForm(auth);
const unavailable = ref(false), retryLogout = ref(false);
let identityRevision = 0;
const identity = createAuthSession(auth, {
  onExpired() {
    if (!publicToken && session.value?.authenticated) {
      clear();
      notice.value = "Session terminée. Reconnectez-vous pour accéder à vos fichiers.";
    }
  },
  async onResume() {
    if (!publicToken && !retryLogout.value) await start().catch(report);
  },
});
let stopSession: (() => void) | undefined;
const selected = ref<number>(), days = ref<number>(), limit = ref<number>();
const input = ref<HTMLInputElement>();
let controller: AbortController | undefined;
let revision = 0;
let linkRevision = 0;
const names = new Intl.Collator("fr", { numeric: true });
const sizes = new Intl.NumberFormat("fr-CH", { maximumFractionDigits: 1 });
const dates = new Intl.DateTimeFormat("fr-CH", { dateStyle: "medium" });
const recent = (a: Item, b: Item) =>
  (b.deleted_at || b.created_at).localeCompare(a.deleted_at || a.created_at) || b.id - a.id;
const sorted = computed(() => {
  const query = filter.value.trim().toLowerCase();
  const items = query ? files.value.filter(file => file.name.toLowerCase().includes(query)) : files.value.slice();
  switch (sort.value) {
    case "name": return items.sort((a, b) => names.compare(a.name, b.name));
    case "reverse": return items.sort((a, b) => names.compare(b.name, a.name));
    case "large": return items.sort((a, b) => b.size - a.size);
    case "small": return items.sort((a, b) => a.size - b.size);
    case "old": return items.sort((a, b) => recent(b, a));
    default: return items.sort(recent);
  }
});

const current = computed(() =>
  selected.value === undefined ? undefined : sorted.value.find(file => file.id === selected.value)
);
watch(current, file => {
  if (!file && selected.value !== undefined) select();
});

function size(bytes: number) {
  const scale = Math.min(4, Math.max(0, Math.floor(Math.log2(bytes || 1) / 10)));
  return sizes.format(bytes / (1024 ** scale)) + " " + ["o", "Ko", "Mo", "Go", "To"][scale];
}
function date(value: string) {
  const day = new Date(value.replace(" ", "T"));
  return Number.isNaN(day.getTime()) ? day.toString() : dates.format(day);
}
function clear() {
  identityRevision++;
  revision++;
  linkRevision++;
  controller?.abort();
  session.value = undefined;
  select();
  stats.value = undefined;
  files.value = [];
  jobs.value = [];
  username.value = "";
  filter.value = "";
  password.value = "";
}
function report(error: unknown) {
  if (error instanceof ApiError && [401, 403].includes(error.status)) clear();
  notice.value = error instanceof Error ? error.message : "Opération impossible.";
}
async function run(action: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  notice.value = "";
  try { await action(); }
  catch (error) { report(error); }
  finally { busy.value = false; loading.value = false; }
}
async function refresh() {
  const id = ++revision;
  let data: { files: Item[]; stats: Stats };
  try {
    data = await request("list.php" + (trash.value ? "?view=trash" : ""), undefined, AbortSignal.timeout(30000));
  } catch (error) {
    if (id === revision) throw error;
    return;
  }
  if (id !== revision) return;
  if (!Array.isArray(data?.files)) throw Error("La liste de fichiers est indisponible.");
  files.value = data.files;
  stats.value = data.stats;
  if (current.value && !trash.value) await loadLinks(current.value.id);
}
async function start() {
  if (publicToken) {
    publicShare.value = (await request<{share: Share}>("share.php?token=" + encodeURIComponent(publicToken))).share;
    return;
  }
  const id = ++identityRevision;
  let account: Session;
  try {
    account = await request<Session>("auth.php?action=status", undefined, AbortSignal.timeout(15000));
  } catch (error) {
    if (id !== identityRevision) return;
    clear();
    unavailable.value = !(error instanceof ApiError && [401, 403].includes(error.status));
    if (unavailable.value) throw Error("Session impossible à vérifier. Réessayez dans un instant.");
    return;
  }
  if (id !== identityRevision) return;
  unavailable.value = false;
  if (session.value?.user?.id !== account.user?.id || !account.is_admin) clear();
  session.value = account;
  if (account.authenticated && account.is_admin) await refresh();
}
async function login() {
  const response = await signIn();
  if (!response.ok) throw Error(response.error || "Connexion refusée.");
  await start();
}
async function logout() {
  clear();
  const result = await identity.logout();
  retryLogout.value = !result.ok && result.status !== 401;
  if (retryLogout.value) throw Error("Déconnexion non confirmée. La session peut rester ouverte.");
}
function view(bin: boolean) {
  if (busy.value) return;
  trash.value = bin;
  files.value = [];
  select();
  filter.value = "";
  void run(refresh);
}
async function loadLinks(fileId: number) {
  const id = ++linkRevision;
  try {
    const data = await request<{shares: Share[]}>("share.php?id=" + fileId, undefined, AbortSignal.timeout(30000));
    if (id === linkRevision && selected.value === fileId) shares.value = data.shares;
  } catch (error) {
    if (id === linkRevision && selected.value === fileId) throw error;
  }
}
function select(file?: Item) {
  selected.value = file?.id;
  shares.value = [];
  days.value = limit.value = undefined;
  if (file && !trash.value) void loadLinks(file.id).catch(report);
}
async function rename(file: Item) {
  const name = window.prompt("Nouveau nom du fichier", file.name)?.trim();
  if (!name || name === file.name) return;
  await request("rename.php", {id: file.id, name});
  await refresh();
}
async function toggleTrash(file: Item) {
  if (!trash.value && !confirm("Mettre ce fichier à la corbeille ? Ses liens seront révoqués immédiatement. Sans restauration, le fichier sera supprimé définitivement après 30 jours.")) return;
  await request("delete.php", {id: file.id, action: trash.value ? "restore" : "delete"});
  await refresh();
  notice.value = trash.value ? "Fichier restauré. Les anciens liens restent désactivés." : "Fichier déplacé dans la corbeille.";
}
async function link(token?: string) {
  await request("share.php", token ? {action: "revoke", token} :
    {action: "create", file_id: selected.value, expires_days: days.value, max_downloads: limit.value});
  await refresh();
}
async function copy(url: string) {
  await navigator.clipboard.writeText(url);
  notice.value = "Lien copié.";
}
let rejectedCount = 0;
function rejectedMessage() {
  const count = rejectedCount === 1 ? "1 fichier refusé" : `${rejectedCount} fichiers refusés`;
  return `${count}. La limite est de ${maxFileSizeGo} Go par fichier.`;
}
function enqueue(list?: FileList | null) {
  if (!list?.length || !session.value?.is_admin) return;
  if (trash.value) {
    if (input.value) input.value.value = "";
    notice.value = "Pour importer des fichiers, revenez à « Fichiers ».";
    return;
  }
  const owner = Number(session.value.user?.id);
  const accepted = Array.from(list).filter(file => !exceedsFileLimit(file));
  const rejected = list.length - accepted.length;
  if (!jobs.value.length) rejectedCount = 0;
  rejectedCount += rejected;
  for (const file of accepted) jobs.value.push({file, owner, id: crypto.randomUUID().replaceAll("-", ""), offset: 0});
  if (input.value) input.value.value = "";
  if (accepted.length && !sending.value) void send();
  if (rejected) notice.value = rejectedMessage();
}
function cancel() {
  const job = jobs.value.shift();
  if (job) forget(job);
}
async function send() {
  if (sending.value) return;
  const local = new AbortController();
  controller = local;
  sending.value = true;
  notice.value = "";
  try {
    while (jobs.value.length) {
      await transfer(jobs.value[0], local.signal);
      local.signal.throwIfAborted();
      jobs.value.shift();
    }
    notice.value = rejectedCount ? `Envoi terminé. ${rejectedMessage()}` : "Envoi terminé.";
    await refresh();
  } catch (error) {
    if (!local.signal.aborted) report(error);
  } finally {
    sending.value = false;
  }
}
let timer: number;
let polling = false;
onMounted(() => {
  stopSession = identity.start();
  void run(start);
  if (!publicToken) timer = window.setInterval(startPolling, 15000);
});
async function startPolling() {
  if (document.hidden || polling || busy.value || !session.value?.authenticated || !session.value.is_admin) return;
  polling = true;
  try { await refresh(); } catch (error) { report(error); }
  finally { polling = false; }
}
onUnmounted(() => { stopSession?.(); clearInterval(timer); controller?.abort(); });
</script>

<template>
  <header><div class="wrap line">
    <div class="brand"><Box :size="24" />ShinedeBox</div>
    <div v-if="session?.authenticated" class="line">
      <span>{{ session.user?.username }}</span>
      <button aria-label="Se déconnecter" :disabled="busy" @click="run(logout)"><LogOut /></button>
    </div>
  </div></header>
  <main class="wrap">
    <p v-if="notice" role="status" class="notice">{{ notice }}</p>
    <p v-if="loading">Chargement…</p>
    <section v-else-if="publicToken" class="panel narrow">
      <template v-if="publicShare?.file">
        <File :size="30"/><h1>{{ publicShare.file.name }}</h1>
        <p>{{ size(publicShare.file.size) }}</p>
        <a class="primary" :href="publicShare.download_url" rel="noreferrer"><Download />Télécharger</a>
      </template>
      <h1 v-else>Lien indisponible</h1>
    </section>
    <section v-else-if="retryLogout || unavailable" class="panel narrow">
      <button class="primary" :disabled="busy" @click="run(retryLogout ? logout : start)">
        {{ retryLogout ? "Réessayer la déconnexion" : "Réessayer" }}
      </button>
    </section>
    <AuthForm v-else-if="!session?.authenticated" class="panel narrow" :pending="busy" @submit="run(login)">
      <h1>Connexion</h1>
      <label>Identifiant<AuthField v-model="username" kind="username" /></label>
      <label>Mot de passe<AuthField v-model="password" kind="password" /></label>
      <button class="primary" :disabled="busy">Se connecter</button>
    </AuthForm>
    <section v-else-if="!session.is_admin" class="panel narrow"><h1>Accès restreint</h1><p>Votre compte n’a pas accès aux fichiers.</p></section>
    <template v-else>
      <section class="heading line">
        <div>
          <h1>{{ trash ? "Corbeille" : "Fichiers" }}</h1>
          <p v-if="trash">Suppression définitive après 30 jours dans la corbeille. Restaurer un fichier ne réactive pas ses anciens liens.</p>
          <p v-else-if="stats">{{ stats.file_count }} fichiers · {{ size(stats.total_size) }} · {{ stats.active_share_count }} liens actifs · {{ stats.total_downloads }} téléchargements</p>
        </div>
        <div class="line">
          <button :disabled="busy" @click="view(!trash)"><Folder v-if="trash"/><Trash2 v-else/>{{ trash ? "Fichiers" : "Corbeille" }}</button>
          <input ref="input" type="file" hidden multiple @change="enqueue(input?.files)"/>
          <button v-if="!trash" class="primary" title="Pour reprendre un envoi interrompu, sélectionnez à nouveau le même fichier." @click="input?.click()"><Upload />Importer</button>
        </div>
      </section>
      <section v-if="jobs.length" class="panel transfer" aria-live="polite">
        <span>{{ jobs[0].file.name }} · {{ jobs[0].checked != null ? "Vérification · " : "" }}{{ size(jobs[0].checked ?? jobs[0].offset) }} / {{ size(jobs[0].file.size) }}</span>
        <progress :value="jobs[0].checked ?? jobs[0].offset" :max="jobs[0].file.size || 1"></progress>
        <button v-if="sending" @click="controller?.abort()">Pause</button>
        <template v-else><button @click="send">Reprendre</button><button @click="cancel">Annuler</button></template>
      </section>
      <div class="desk" :class="{split: current}">
        <section class="panel shelf" @dragover.prevent @drop.prevent="enqueue($event.dataTransfer?.files)">
          <div class="toolbar">
            <label class="search"><Search /><input v-model="filter" aria-label="Rechercher" placeholder="Rechercher un fichier"/></label>
            <select v-model="sort" aria-label="Trier">
              <option value="recent">Plus récents</option><option value="old">Plus anciens</option>
              <option value="name">Nom A–Z</option><option value="reverse">Nom Z–A</option>
              <option value="large">Plus lourds</option><option value="small">Plus légers</option>
            </select>
            <button aria-label="Actualiser" :disabled="busy" @click="run(refresh)"><RefreshCw /></button>
          </div>
          <p v-if="!trash && !filter" class="drop">Glissez vos fichiers ici ou cliquez sur Importer. Limite de {{ maxFileSizeGo }} Go par fichier.</p>
          <button v-for="file in sorted" :key="file.id" v-memo="[file, file.id === selected]" class="row" :aria-pressed="file.id === selected" @click="select(file)">
            <File/><strong>{{ file.name }}</strong><span>{{ size(file.size) }}</span>
            <span>{{ date(file.deleted_at || file.created_at) }}</span>
          </button>
          <p v-if="!sorted.length" class="empty">{{ filter ? "Aucun résultat" : "Aucun fichier" }}</p>
        </section>
        <aside v-if="current" class="panel">
          <div class="line"><h2>{{ current.name }}</h2><button aria-label="Fermer" @click="select()"><X /></button></div>
          <p>{{ current.owner_username || "Compte supprimé" }} · {{ size(current.size) }} · {{ current.download_count }} téléchargements</p>
          <button v-if="trash" class="primary" :disabled="busy" @click="run(() => toggleTrash(current!))"><RotateCcw />Restaurer</button>
          <template v-else>
            <div class="actions">
              <a :href="current.download_url" class="primary"><Download />Télécharger</a>
              <button :disabled="busy" @click="run(() => rename(current!))">Renommer</button>
              <button :disabled="busy" aria-label="Mettre à la corbeille" @click="run(() => toggleTrash(current!))"><Trash2 /></button>
            </div>
            <form @submit.prevent="run(() => link())">
              <h3>Partager</h3>
              <label>Validité en jours<input v-model.number="days" type="number" min="1" max="3650" placeholder="Sans expiration" /></label>
              <label>Téléchargements maximum<input v-model.number="limit" type="number" min="1" max="1000000" placeholder="Sans limite" /></label>
              <button :disabled="busy"><Check/>Créer un lien public</button>
            </form>
            <div v-for="share in shares" :key="share.token" class="share">
              <p>{{ !share.is_active ? "Révoqué" : share.is_usable ? "Actif" : "Inactif" }} · {{ share.download_count }} / {{ share.max_downloads || "∞" }} · {{ share.expires_at ? date(share.expires_at) : "Sans expiration" }}</p>
              <div v-if="share.is_usable" class="actions">
                <button :disabled="busy" @click="run(() => copy(share.share_url))"><Copy />Copier</button>
                <button :disabled="busy" @click="run(() => link(share.token))">Révoquer</button>
              </div>
            </div>
          </template>
        </aside>
      </div>
    </template>
  </main>
</template>
