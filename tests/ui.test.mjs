// Build first. Intercept all traffic before navigation, including fonts and APIs.
import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";

test("session and project under mobile and desktop viewports, fully mocked", async t => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  t.after(() => browser.close());
  const page = await browser.newPage({ serviceWorkers: "block", viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(5000);
  page.on("dialog", dialog => dialog.accept());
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
  await page.getByRole("button",{name:"Corbeille"}).click();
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
  await page.goto(local+"/s/"+"a".repeat(40));
  await page.getByRole("link",{name:"Télécharger"}).waitFor();
  assert.deepEqual(errors, []);
});
