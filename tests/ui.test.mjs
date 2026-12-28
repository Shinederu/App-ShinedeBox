// Build first. Intercept all traffic before navigation, including fonts and APIs.
import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";

test("session and project under mobile and desktop viewports, fully mocked", async t => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  t.after(() => browser.close());
  const page = await browser.newPage({ serviceWorkers: "block", viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(5000);
  let confirmation;
  page.on("dialog", dialog => {
    confirmation = dialog.message();
    return dialog.accept();
  });
  const errors = [];
  page.on("pageerror", err => errors.push(err.message));
  let authenticated = false;
  const user = { id: 1, username: "Test" };
  const calls = [];
  let trash = false;
  let uploads = 0;
  const file = {id:1, name:"Archive.tgz", size:55, created_at:"2026-01-01", download_count:0};
  const local = "https://ui.example.test";
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (url.origin === local) {
      if (path === "/" || path.startsWith("/s/")) return route.fulfill({ path: "dist/index.html" });
      if (/^\/assets\/[\w.-]+$/.test(path)) return route.fulfill({ path: "dist" + path });
      return route.abort();
    }
    const headers = { "Access-Control-Allow-Origin": local, "Access-Control-Allow-Credentials": "true" };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: {
      ...headers, "Access-Control-Allow-Headers": "content-type", "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
    }});
    const action = url.searchParams.get("action") ?? (path.includes("/auth/") ? route.request().postDataJSON()?.action : null);
    calls.push(action);
    if (action === "login") authenticated = true;
    if (action === "logout") authenticated = false;
    const reply = data => route.fulfill({ headers, json: { success: true, data } });
    if (action === "sessionActivity") return reply({ active: authenticated });
    if (path.includes("/auth/")) return reply({ user });
    if (action === "status") return reply({ authenticated, user, is_admin: true });
    if (path.endsWith("list.php")) return reply({ files: (url.searchParams.has("view")===trash) ? [file] : [],
      stats:{file_count:1,total_size:55,active_share_count:0,total_downloads:0} });
    if (path.endsWith("share.php")) return reply({shares:[],share:{file,download_url:local}});
    if (path.endsWith("delete.php")) {
      trash = route.request().postDataJSON().action === "delete";
      return reply({});
    }
    if (path.endsWith("upload.php")) {
      uploads++;
      return reply(uploads === 1 ? {offset:1048576} : {offset:1048600,file});
    }
    return route.abort();
  });
  await page.goto(local);
  await page.getByLabel("Identifiant").fill("Test");
  await page.getByLabel("Mot de passe").fill("fixture");
  await page.getByRole("button", { name: "Se connecter" }).click();
  const noOverflow = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  const item = page.getByRole("button",{name:/Archive.tgz/});
  await item.click();
  await noOverflow();
  await page.getByLabel("Mettre à la corbeille").click();
  await page.getByText(/Fichier déplacé/).waitFor();
  assert.match(confirmation, /liens seront révoqués immédiatement/);
  assert.match(confirmation, /supprimé définitivement après 30 jours/);
  await page.getByRole("button",{name:"Corbeille"}).click();
  await page.getByText(/Suppression définitive après 30 jours.*ne réactive pas ses anciens liens/).waitFor();
  await item.click();
  await page.getByRole("button",{name:"Restaurer"}).click();
  await page.getByText(/Fichier restauré/).waitFor();
  await page.getByRole("button",{name:"Fichiers"}).click();
  await page.locator('input[type="file"]').setInputFiles({name:"fixture.bin", mimeType:"application/octet-stream",buffer:Buffer.alloc(1048600)});
  await page.getByText("Envoi terminé.").waitFor();
  assert.equal(uploads, 2);
  await page.setViewportSize({width:1280,height:800});
  await noOverflow();
  await page.getByLabel("Se déconnecter").click();
  await page.getByRole("button",{name:"Se connecter"}).waitFor();
  assert.equal(authenticated, false);
  const activity = page.waitForResponse(response =>
    new URL(response.url()).pathname.startsWith("/auth/") &&
    response.request().method() === "POST" && response.request().postDataJSON().action === "sessionActivity");
  await page.goto(local+"/s/"+"a".repeat(40));
  assert.equal((await (await activity).json()).data.active, false);
  await page.getByRole("link",{name:"Télécharger"}).waitFor();
  assert.deepEqual(errors, []);
});

test("resume after closing a tab uses the server offset and verifies the entire file and owner", async t => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  t.after(() => browser.close());
  const context = await browser.newContext({serviceWorkers:"block"});
  const local = "https://ui.example.test";
  const block = 1048576;
  const original = Buffer.alloc(block * 3 + 19, 5);
  const changed = Buffer.from(original);
  changed[block+10] = 6;
  const name = "unpublished.bin";
  let owner = 1;
  let stop = true;
  const seen = [];
  const errors = [];
  const headers = {"Access-Control-Allow-Origin":local, "Access-Control-Allow-Credentials":"true"};
  await context.route("**/*", async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin === local) {
      if (url.pathname==="/") return route.fulfill({path:"dist/index.html"});
      if (/^\/assets\/[\w.-]+$/.test(url.pathname)) return route.fulfill({path:"dist"+url.pathname});
      return route.abort();
    }
    const ok = data => route.fulfill({headers,json:{success:true,data}});
    if (url.pathname.startsWith("/auth/") && req.postDataJSON()?.action === "sessionActivity") return ok({active:true});
    if (url.pathname.endsWith("auth.php")) return ok({authenticated:true,is_admin:true,user:{id:owner,username:"Test"}});
    if (url.pathname.endsWith("list.php")) return ok({files:[]});
    if (!url.pathname.endsWith("upload.php")) return route.abort();
    const form = await new Response(req.postDataBuffer(),{headers:{"Content-Type":req.headers()["content-type"]}}).formData();
    const id = form.get("upload");
    const offset = Number(form.get("offset"));
    seen.push({id,offset});
    if (stop) return route.fulfill({status:400,headers,json:{success:false,error:"Interruption de test"}});
    if (offset === 0) return ok({offset:3*block});
    return ok({offset:original.length,file:{id:2,name}});
  });
  async function open(buffer) {
    const page = await context.newPage();
    page.setDefaultTimeout(7000);
    page.on("pageerror",err=>errors.push(err.message));
    await page.goto(local);
    await page.locator('input[type="file"]').setInputFiles({name,mimeType:"application/octet-stream",buffer});
    await page.getByText(stop ? "Interruption de test" : "Envoi terminé.").waitFor();
    return page;
  }
  const markers = page => page.evaluate(() => Object.entries(localStorage).filter(([key])=>key.startsWith("shinedebox:resume:")));
  let page = await open(original);
  const first = seen[0].id;
  const saved = await markers(page);
  assert.equal(saved.length,1);
  assert.ok(!JSON.stringify(saved).includes(name));
  await page.close();
  page = await open(changed);
  assert.notEqual(first,seen.at(-1).id);
  await page.getByRole("button",{name:"Annuler"}).click();
  assert.deepEqual(await markers(page),saved);
  await page.close();
  owner=2;
  page=await open(original);
  assert.notEqual(first,seen.at(-1).id);
  await page.close();
  owner=1;
  stop=false;
  page=await open(original);
  assert.deepEqual(seen.slice(-2),[{id:first,offset:0},{id:first,offset:3*block}]);
  assert.equal((await markers(page)).length,1);
  await page.close();
  owner=2;
  const oldId = seen[2].id;
  await context.addInitScript(()=>{
    for (const key of Object.keys(localStorage)) if (key.startsWith("shinedebox:resume:"))
      localStorage.setItem(key,localStorage.getItem(key).split(":")[0]+":"+(Date.now()-8*86400000));
  });
  page=await open(original);
  assert.notEqual(seen.at(-1).id,oldId);
  assert.deepEqual(await markers(page),[]);
  assert.deepEqual(errors,[]);
});

test("sorts, filters and polls only for authorized users without browser storage", async t => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  t.after(() => browser.close());
  const page = await browser.newPage({ serviceWorkers: "block" });
  page.setDefaultTimeout(5000);
  const local = "https://ui.example.test";
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", { get() { throw new DOMException("Storage disabled"); } });
    const interval = window.setInterval;
    window.setInterval = (fn, ms, ...args) => {
      if (ms !== 15000) return interval(fn, ms, ...args);
      window.poll = fn;
      return 0;
    };
  });
  const files = [
    {id:1, name:"Test10", size:1000, created_at:"2026-01-01"},
    {id:2, name:"Test2", size:10, created_at:"2026-01-02"},
    {id:3, name:"Autre", size:100, created_at:"2026-01-02"},
  ];
  let allowed = true;
  let lists = 0;
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  await page.route("**/*", async route => {
    const { origin, pathname } = new URL(route.request().url());
    if (origin === local && pathname === "/") return route.fulfill({path:"dist/index.html"});
    if (origin === local && /^\/assets\/[\w.-]+$/.test(pathname)) return route.fulfill({path:"dist"+pathname});
    const headers = {"Access-Control-Allow-Origin":local, "Access-Control-Allow-Credentials":"true"};
    const ok = data => route.fulfill({headers,json:{success:true,data}});
    if (pathname.startsWith("/auth/") && route.request().postDataJSON()?.action === "sessionActivity") return ok({active:true});
    if (pathname.endsWith("auth.php")) return ok({authenticated:true, is_admin:allowed, user:{id:1,username:"Test"}});
    if (pathname.endsWith("list.php")) {
      if (++lists === 2) {
        await pending;
        return route.fulfill({status:403, headers,json:{success:false,error:"Obsolete"}});
      }
      return ok({files});
    }
    return route.abort();
  });
  await page.goto(local);
  await page.locator(".row").first().waitFor();
  const order = async () => (await page.locator(".row strong").allTextContents()).join(",");
  for (const [mode, expected] of Object.entries({
    recent:"Autre,Test2,Test10", old:"Test10,Test2,Autre", name:"Autre,Test2,Test10",
    reverse:"Test10,Test2,Autre", large:"Test10,Autre,Test2", small:"Test2,Autre,Test10",
  })) {
    await page.getByLabel("Trier").selectOption(mode);
    assert.equal(await order(), expected);
  }
  await page.getByLabel("Rechercher").fill(" TEST ");
  assert.equal(await order(), "Test2,Test10");
  const first = page.waitForRequest(req => req.url().endsWith("list.php"));
  await page.evaluate(() => { window.pendingPoll = window.poll(); });
  await first;
  assert.equal(await page.evaluate(() => window.poll().then(() => "skipped")), "skipped");
  await page.getByLabel("Actualiser").click();
  await page.locator('[aria-label="Actualiser"]:enabled').waitFor();
  release();
  await page.evaluate(() => window.pendingPoll);
  assert.equal(await order(), "Test2,Test10");
  assert.equal(lists, 3);
  allowed = false;
  await page.reload();
  await page.getByText("Accès restreint").waitFor();
  await page.evaluate(() => window.poll());
  assert.equal(lists, 3);
});

async function openLibrary(t, handlers, width) {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  t.after(() => browser.close());
  const page = await browser.newPage({ serviceWorkers: "block", viewport: {width, height: 850} });
  page.setDefaultTimeout(5000);
  const local = "https://ui.example.test";
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (url.origin === local && path === "/") return route.fulfill({path: "dist/index.html"});
    if (url.origin === local && /^\/assets\/[\w.-]+$/.test(path)) return route.fulfill({path: "dist" + path});
    const headers = {"Access-Control-Allow-Origin": local, "Access-Control-Allow-Credentials": "true"};
    const reply = data => route.fulfill({headers, json: {success: true, data}});
    if (path.startsWith("/auth/") && request.postDataJSON()?.action === "sessionActivity") return reply({active:true});
    if (path.endsWith("/auth.php")) return reply({authenticated: true, is_admin: true, user: {id: 1, username: "Test"}});
    if (path.endsWith("/list.php")) return reply({files: handlers.files?.(url.searchParams.has("view")) ?? []});
    if (path.endsWith("/share.php")) return reply({shares: []});
    if (path.endsWith("/upload.php") && handlers.upload) return reply(await handlers.upload(request));
    return route.abort();
  });
  await page.goto(local);
  await page.getByRole("button", {name: "Importer"}).waitFor();
  return page;
}

test("rejects files above 100 GiB before reading any data and accepts the exact limit", async t => {
  const page = await openLibrary(t, { upload: async () => ({offset: 1, file: {id: 1}}) }, 390);
  await page.getByText(/Limite de 100 Go par fichier/).waitFor();
  const uploads = [];
  page.on("request", request => {
    if (request.url().endsWith("/upload.php")) uploads.push(request.url());
  });
  const pick = bytes => page.locator('input[type="file"]').evaluate((input, bytes) => {
    const data = new DataTransfer();
    data.items.add(new File(["x"], "large.bin"));
    input.files = data.files;
    const file = input.files[0];
    Object.defineProperty(file, "size", {value: bytes});
    // Stop at the first read. Never allocate or hash a large fixture.
    file.slice = () => { throw Error("Lecture de test"); };
    input.dispatchEvent(new Event("change", {bubbles: true}));
  }, bytes);
  const limit = 100 * 1024 ** 3;
  await pick(limit + 1);
  await page.getByRole("status").filter({hasText: /1 fichier refusé.*100 Go/}).waitFor();
  assert.equal(await page.locator(".transfer").count(), 0);
  await pick(limit);
  await page.getByText("Lecture de test").waitFor();
  assert.deepEqual(uploads, []);
  await page.getByRole("button", {name: "Annuler"}).click();
  await page.locator('input[type="file"]').evaluate((input, limit) => {
    const data = new DataTransfer();
    data.items.add(new File(["x"], "too-big.bin"));
    data.items.add(new File(["y"], "small.txt"));
    input.files = data.files;
    Object.defineProperty(input.files[0], "size", {value: limit + 1});
    input.dispatchEvent(new Event("change", {bubbles: true}));
  }, limit);
  await page.getByText(/Envoi terminé.*1 fichier refusé/).waitFor();
  assert.equal(uploads.length, 1);
});

test("trash rejects new imports without interrupting the current transfer", async t => {
  const names = [];
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  const page = await openLibrary(t, {
    async upload(request) {
      const form = await new Response(request.postDataBuffer(), {headers: {
        "Content-Type": request.headers()["content-type"],
      }}).formData();
      names.push(form.get("name"));
      await pending;
      return {offset: 3, file: {id: 1}};
    },
  }, 1280);
  const drop = async name => {
    const dataTransfer = await page.evaluateHandle(name => {
      const data = new DataTransfer();
      data.items.add(new File(["abc"], name, {type: "text/plain"}));
      return data;
    }, name);
    await page.locator(".shelf").dispatchEvent("drop", {dataTransfer});
    await dataTransfer.dispose();
  };
  const started = page.waitForRequest(request => request.url().endsWith("/upload.php"));
  await drop("ok.txt");
  await started;
  await page.getByRole("button", {name: "Corbeille"}).click();
  await page.getByRole("heading", {name: "Corbeille"}).waitFor();
  await drop("blocked.txt");
  const notice = page.getByRole("status");
  await notice.filter({hasText: /revenez à « Fichiers »/}).waitFor();
  await page.locator('input[type="file"]').setInputFiles({name:"picker.txt", mimeType:"text/plain", buffer:Buffer.from("abc")});
  await page.getByRole("button", {name: "Pause"}).waitFor();
  finish();
  await page.getByText("Envoi terminé.").waitFor();
  assert.deepEqual(names, ["ok.txt"]);
  await drop("blocked-again.txt");
  await notice.filter({hasText: /revenez à « Fichiers »/}).waitFor();
  assert.equal(await page.locator(".transfer").count(), 0);
  await page.getByRole("button", {name: "Fichiers"}).click();
  await drop("next.txt");
  await page.getByText("Envoi terminé.").waitFor();
  assert.deepEqual(names, ["ok.txt", "next.txt"]);
});

test("filtering clears hidden selections, including after refresh and in trash", async t => {
  const file = {id: 1, name: "Note.txt", size: 3, created_at: "2026-01-01", download_count: 0};
  const page = await openLibrary(t, {files: () => [file]}, 390);
  const filter = page.getByLabel("Rechercher");
  const panel = page.locator("aside");
  const row = page.locator(".row");
  for (const trash of [false, true]) {
    if (trash) await page.getByRole("button", {name: "Corbeille"}).click();
    await row.click();
    await filter.fill(" NOTE ");
    assert.equal(await panel.isVisible(), true);
    await filter.fill("absent");
    await page.getByText("Aucun résultat").waitFor();
    assert.equal(await panel.count(), 0);
    await filter.fill("");
    assert.equal(await row.getAttribute("aria-pressed"), "false");
    assert.equal(await panel.count(), 0);
  }
  await page.getByRole("button", {name: "Fichiers"}).click();
  await row.click();
  await filter.fill("note");
  file.name = "Archive.txt";
  await page.getByLabel("Actualiser").click();
  await page.getByText("Aucun résultat").waitFor();
  await filter.fill("");
  await page.getByText("Archive.txt", {exact:true}).waitFor();
  assert.equal(await panel.count(), 0);
});

test("a failed status or logout is retryable and confirmed logout clears the other tab", async t => {
  const browser = await chromium.launch({executablePath:process.env.CHROME_BIN});
  t.after(() => browser.close());
  const context = await browser.newContext({serviceWorkers:"block"});
  context.setDefaultTimeout(6000);
  const local = "https://ui.example.test";
  const headers = {"Access-Control-Allow-Origin":local,"Access-Control-Allow-Credentials":"true",
    "Access-Control-Allow-Methods":"POST, GET, OPTIONS","Access-Control-Allow-Headers":"content-type"};
  let statusUnavailable = true, logoutUnavailable = true, connected = true;
  await context.route("**/*", async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin === local) {
      if (url.pathname === "/") return route.fulfill({path:"dist/index.html"});
      if (/^\/assets\/[\w.-]+$/.test(url.pathname)) return route.fulfill({path:"dist"+url.pathname});
      return route.abort();
    }
    if (req.method()==="OPTIONS") return route.fulfill({headers,status:204});
    const action = url.searchParams.get("action") ?? req.postDataJSON()?.action;
    const ok = data => route.fulfill({headers,json:{success:true,data}});
    const down = () => route.fulfill({headers,status:503,json:{success:false}});
    if (action==="sessionActivity") return ok({active:connected});
    if (action==="status") return statusUnavailable ? down() :
      ok({authenticated:connected, is_admin:connected, user:connected ? {id:4,username:"Demo"} : null});
    if (action==="logout") {
      if (logoutUnavailable) return down();
      connected=false;
      return ok({});
    }
    if (url.pathname.endsWith("list.php")) return ok({files:[],stats:{file_count:0,total_size:0}});
    return route.abort();
  });
  const one = await context.newPage(), two = await context.newPage();
  await one.goto(local);
  await one.getByText(/Session impossible à vérifier/).waitFor();
  statusUnavailable=false;
  await one.getByRole("button",{name:"Réessayer"}).click();
  await one.getByText("Demo").waitFor();
  await two.goto(local);
  await two.getByLabel("Se déconnecter").click();
  await two.getByText(/Déconnexion non confirmée/).waitFor();
  assert.equal(await one.getByText("Demo").count(),1);
  logoutUnavailable=false;
  await two.getByRole("button",{name:"Réessayer la déconnexion"}).click();
  await one.getByLabel("Identifiant").waitFor();
  assert.equal(await one.getByText("Demo").count(),0);
  assert.equal(connected,false);
});
