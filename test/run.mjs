// Smoke test: loads the built main.js with a minimal mock of the Obsidian API (jsdom) and hits the live APIs.
import { createRequire } from "module";
import Module from "module";
const require = createRequire(import.meta.url);
const { JSDOM } = require(process.env.JSDOM_PATH || "jsdom");
const dom = new JSDOM("<html><body></body></html>", { pretendToBeVisual: true });
globalThis.window = dom.window; globalThis.document = dom.window.document; globalThis.Node = dom.window.Node;
globalThis.HTMLElement = dom.window.HTMLElement;
const P = dom.window.HTMLElement.prototype;
P.createEl = function (tag, o = {}) { const e = document.createElement(tag); if (o.text) e.textContent = o.text; if (o.cls) e.className = o.cls; if (o.href) e.setAttribute("href", o.href); if (o.attr) for (const [k, v] of Object.entries(o.attr)) e.setAttribute(k, v); this.append(e); return e; };
P.createDiv = function (o) { return this.createEl("div", o); }; P.createSpan = function (o) { return this.createEl("span", o); };
P.empty = function () { this.replaceChildren(); }; P.appendText = function (t) { this.append(t); }; P.addClass = function (c) { this.classList.add(c); };
const opened = [];
const mock = {
  Plugin: class { constructor() { this.app = { workspace: {} }; this.pp = []; this.cmds = []; } registerMarkdownPostProcessor(f) { this.pp.push(f); } registerDomEvent(t, e, f) { t.addEventListener(e, f); } addCommand(c) { this.cmds.push(c); } addSettingTab() {} async loadData() { return null; } async saveData() {} },
  Modal: class { constructor(app) { this.app = app; this.contentEl = document.createElement("div"); this.modalEl = document.createElement("div"); } setTitle(t) { this.title = t; } open() { opened.push(this); this.onOpen(); } close() {} },
  Notice: class { constructor(m) { console.log("Notice:", m); } },
  PluginSettingTab: class {}, Setting: class {}, MarkdownView: class {},
  requestUrl: async ({ url }) => { const r = await fetch(url); const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch {} return { status: r.status, json, text }; },
};
const orig = Module._load;
Module._load = function (req, ...rest) { return req === "obsidian" ? mock : orig.call(this, req, ...rest); };
const Plugin = require("../main.js").default;
const plugin = new Plugin();
await plugin.onload();
const el = document.createElement("div");
el.innerHTML = "<p>Catnip (Nepeta cataria L.) next to Mentha x piperita.</p><pre><code>Nepeta cataria</code></pre>";
document.body.append(el);
plugin.pp[0](el, {});
const spans = [...el.querySelectorAll("span.saatpilot-taxon")].map((s) => s.dataset.saatpilotName);
console.log("highlighted:", spans, "commands:", plugin.cmds.map((c) => c.id));
el.querySelector("span.saatpilot-taxon").dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
await new Promise((r) => setTimeout(r, 8000));
const text = opened[0].contentEl.textContent;
console.log("modal:", opened[0].title, "|", text.slice(0, 200));
const editor = { getSelection: () => "", getCursor: () => ({ line: 0, ch: 12 }), getLine: () => "Wir säen Nepeta cataria aus." };
console.log("nameAtCursor:", plugin.nameAtCursor(editor));
const ok = spans.length === 2 && spans[0] === "Nepeta cataria" && /Lamiaceae/.test(text) && /catnip/i.test(text) && plugin.nameAtCursor(editor) === "Nepeta cataria";
console.log(ok ? "OBSIDIAN OK" : "OBSIDIAN FAIL");
process.exit(ok ? 0 : 1);
