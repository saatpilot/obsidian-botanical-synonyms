/*
 * SaatPilot Botanical Synonyms for Obsidian
 * Made by SaatPilot, online seed shop from Germany: https://www.saatpilot.de
 * Source (MIT): https://github.com/saatpilot/botanical-synonyms
 */
import { App, Editor, MarkdownView, Modal, Notice, Plugin, PluginSettingTab, Setting, requestUrl } from "obsidian";
import generaText from "./lib/genera.txt";
import type { FetchLike, PlantMatch, SaatPilotApi, SaatPilotDetect, TaxonRecord } from "./lib/types";
// The shared extension modules are UMD/CommonJS.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const api: SaatPilotApi = require("./lib/api.js");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const detect: SaatPilotDetect = require("./lib/detect.js");

type DisplayMode = "synonyms" | "vernacular" | "both";
type Lang = "en" | "de";

interface BotanicalSettings {
  highlightInReadingView: boolean;
  displayMode: DisplayMode;
  language: Lang;
}

const DEFAULT_SETTINGS: BotanicalSettings = {
  highlightInReadingView: true,
  displayMode: "both",
  language: "en",
};

const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const TEXT: Record<Lang, Record<string, string>> = {
  en: {
    accepted: "Accepted name",
    synonymOf: "Synonym of",
    status: "Status",
    family: "Family",
    synonyms: "Synonyms",
    english: "English common names",
    noSynonyms: "No synonyms recorded.",
    noEnglish: "No English common names at GBIF.",
    notFound: "No plant entry in Catalogue of Life or GBIF.",
    network: "The data sources are not reachable right now. Please try again later.",
    loading: "Loading…",
    homotypic: "Homotypic synonym (same type)",
    noSelection: "Select a scientific plant name first, or place the cursor on one.",
    noneInNote: "No scientific plant names found in this note.",
    namesInNote: "Plant names in this note",
  },
  de: {
    accepted: "Akzeptierter Name",
    synonymOf: "Synonym von",
    status: "Status",
    family: "Familie",
    synonyms: "Synonyme",
    english: "Englische Trivialnamen",
    noSynonyms: "Keine Synonyme verzeichnet.",
    noEnglish: "Keine englischen Trivialnamen bei GBIF.",
    notFound: "Kein Pflanzeneintrag im Catalogue of Life oder bei GBIF.",
    network: "Die Quellen sind gerade nicht erreichbar. Bitte später erneut versuchen.",
    loading: "Wird geladen …",
    homotypic: "Homotypisches Synonym (gleicher Typus)",
    noSelection: "Bitte zuerst einen wissenschaftlichen Pflanzennamen markieren oder den Cursor darauf setzen.",
    noneInNote: "Keine wissenschaftlichen Pflanzennamen in dieser Notiz gefunden.",
    namesInNote: "Pflanzennamen in dieser Notiz",
  },
};

const obsidianFetch: FetchLike = async (url: string) => {
  const response = await requestUrl({ url, method: "GET", headers: { Accept: "application/json" }, throw: false });
  return {
    ok: response.status >= 200 && response.status < 300,
    status: response.status,
    json: async () => response.json as unknown,
  };
};

export default class BotanicalSynonymsPlugin extends Plugin {
  settings: BotanicalSettings = { ...DEFAULT_SETTINGS };
  private genera: Set<string> = new Set();
  private cache = new Map<string, { at: number; record: TaxonRecord }>();

  t(key: string): string {
    return TEXT[this.settings.language][key] ?? TEXT.en[key] ?? key;
  }

  async onload(): Promise<void> {
    await this.loadSettings();
    this.genera = detect.loadGenusSet(generaText);

    this.registerMarkdownPostProcessor((element) => {
      if (!this.settings.highlightInReadingView) return;
      this.highlight(element);
    });

    this.registerDomEvent(document, "click", (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      const span = target?.closest?.("span.saatpilot-taxon") as HTMLElement | null;
      if (!span) return;
      event.preventDefault();
      event.stopPropagation();
      this.openLookup(span.dataset.saatpilotName ?? "", span.dataset.saatpilotDisplay);
    });

    this.registerDomEvent(document, "keydown", (event: KeyboardEvent) => {
      if (event.key !== "Enter") return;
      const target = event.target as HTMLElement | null;
      if (target?.classList?.contains("saatpilot-taxon")) {
        event.preventDefault();
        this.openLookup(target.dataset.saatpilotName ?? "", target.dataset.saatpilotDisplay);
      }
    });

    this.addCommand({
      id: "look-up-selected-plant-name",
      name: "Look up selected plant name",
      editorCallback: (editor: Editor) => {
        const name = this.nameAtCursor(editor);
        if (!name) {
          new Notice(this.t("noSelection"));
          return;
        }
        this.openLookup(name);
      },
    });

    this.addCommand({
      id: "list-plant-names-in-note",
      name: "List plant names in current note",
      checkCallback: (checking: boolean) => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (!view) return false;
        if (!checking) {
          const matches = detect.findPlantNames(view.editor.getValue(), this.genera);
          if (!matches.length) new Notice(this.t("noneInNote"));
          else new NameListModal(this.app, this, matches).open();
        }
        return true;
      },
    });

    this.addSettingTab(new BotanicalSettingTab(this.app, this));
  }

  highlight(root: HTMLElement): void {
    // Never touch code, math or frontmatter.
    root.querySelectorAll<HTMLElement>("pre, code, .frontmatter, .math, .internal-embed").forEach((element) => {
      element.dataset.saatpilotSkip = "true";
    });
    if (root.matches("pre, code, .frontmatter, .math")) return;
    const queue: Element[] = [root];
    const seen = new Set<Element>();
    while (queue.length) {
      const block = queue.shift() as Element;
      if (seen.has(block)) continue;
      seen.add(block);
      for (const child of detect.highlightBlock(block, this.genera)) queue.push(child);
    }
  }

  nameAtCursor(editor: Editor): string {
    const selection = editor.getSelection().trim();
    if (selection) return selection;
    const cursor = editor.getCursor();
    const line = editor.getLine(cursor.line);
    const hit = detect.findPlantNames(line, this.genera).find((m) => cursor.ch >= m.start && cursor.ch <= m.end);
    return hit ? hit.lookupName : "";
  }

  async lookup(name: string): Promise<TaxonRecord> {
    const key = api.normalizeQueryName(name).toLowerCase();
    const cached = this.cache.get(key);
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.record;
    const record = await api.lookupTaxon(name, obsidianFetch);
    if (key) this.cache.set(key, { at: Date.now(), record });
    return record;
  }

  openLookup(name: string, display?: string): void {
    if (!name) return;
    new TaxonModal(this.app, this, name, display ?? name).open();
  }

  async loadSettings(): Promise<void> {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, (await this.loadData()) as Partial<BotanicalSettings>);
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }
}

class TaxonModal extends Modal {
  constructor(
    app: App,
    private plugin: BotanicalSynonymsPlugin,
    private name: string,
    private display: string
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    this.modalEl.addClass("saatpilot-modal");
    this.setTitle(this.display);
    contentEl.createEl("p", { text: this.plugin.t("loading"), cls: "saatpilot-note" });
    this.plugin.lookup(this.name).then(
      (record) => this.render(record),
      () => {
        contentEl.empty();
        contentEl.createEl("p", { text: this.plugin.t("network"), cls: "saatpilot-note" });
      }
    );
  }

  render(record: TaxonRecord): void {
    const { contentEl } = this;
    const t = (key: string) => this.plugin.t(key);
    contentEl.empty();
    if (!record.found) {
      contentEl.createEl("p", { text: t("notFound"), cls: "saatpilot-note" });
      return;
    }
    const synonym = (record.matchedStatus ?? "").includes("synonym");
    const head = contentEl.createEl("p", { cls: "saatpilot-accepted" });
    head.appendText((synonym ? t("synonymOf") : t("accepted")) + ": ");
    head.createEl("em", { text: record.acceptedName ?? "" });
    const meta = [t("status") + ": " + (record.acceptedStatus ?? "")];
    if (record.family) meta.push(t("family") + ": " + record.family);
    contentEl.createEl("p", { text: meta.join(" · "), cls: "saatpilot-meta" });

    const mode = this.plugin.settings.displayMode;
    if (mode === "synonyms" || mode === "both") {
      const synonyms = record.synonyms ?? [];
      contentEl.createEl("h4", { text: `${t("synonyms")} (${synonyms.length})` });
      if (!synonyms.length) contentEl.createEl("p", { text: t("noSynonyms"), cls: "saatpilot-note" });
      const list = contentEl.createEl("ul", { cls: "saatpilot-synonyms" });
      for (const item of synonyms) {
        const li = list.createEl("li");
        if (item.kind === "homotypic") li.createSpan({ text: "≡ ", cls: "saatpilot-mark", attr: { title: t("homotypic") } });
        li.createEl("em", { text: item.name });
        if (item.authorship) li.appendText(" " + item.authorship);
      }
    }
    if (mode === "vernacular" || mode === "both") {
      const names = record.englishNames ?? [];
      contentEl.createEl("h4", { text: `${t("english")} (${names.length})` });
      if (!names.length) contentEl.createEl("p", { text: t("noEnglish"), cls: "saatpilot-note" });
      const list = contentEl.createEl("ul", { cls: "saatpilot-names" });
      for (const name of names) list.createEl("li", { text: name });
    }
    const foot = contentEl.createDiv({ cls: "saatpilot-foot" });
    for (const link of record.links ?? []) {
      foot.createEl("a", { text: link.source === "GBIF" ? "GBIF" : "Catalogue of Life", href: link.url });
    }
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

class NameListModal extends Modal {
  constructor(
    app: App,
    private plugin: BotanicalSynonymsPlugin,
    private matches: PlantMatch[]
  ) {
    super(app);
  }

  onOpen(): void {
    this.setTitle(this.plugin.t("namesInNote"));
    const unique = new Map<string, string>();
    for (const match of this.matches) if (!unique.has(match.lookupName)) unique.set(match.lookupName, match.displayName);
    const list = this.contentEl.createEl("ul", { cls: "saatpilot-list" });
    for (const [lookupName, displayName] of unique) {
      const link = list.createEl("li").createEl("a", { text: displayName, href: "#" });
      link.addEventListener("click", (event) => {
        event.preventDefault();
        this.close();
        this.plugin.openLookup(lookupName, displayName);
      });
    }
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

class BotanicalSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    private plugin: BotanicalSynonymsPlugin
  ) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    new Setting(containerEl)
      .setName("Mark plant names in reading view")
      .setDesc("Underline detected scientific plant names in reading view. Click a name to look it up. Reopen notes after changing.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.highlightInReadingView).onChange(async (value) => {
          this.plugin.settings.highlightInReadingView = value;
          await this.plugin.saveSettings();
        })
      );
    new Setting(containerEl)
      .setName("Show")
      .setDesc("What the lookup window shows.")
      .addDropdown((dropdown) =>
        dropdown
          .addOptions({ synonyms: "Synonyms", vernacular: "English common names", both: "Both" })
          .setValue(this.plugin.settings.displayMode)
          .onChange(async (value) => {
            this.plugin.settings.displayMode = value as DisplayMode;
            await this.plugin.saveSettings();
          })
      );
    new Setting(containerEl)
      .setName("Language")
      .setDesc("Language of the lookup window.")
      .addDropdown((dropdown) =>
        dropdown
          .addOptions({ en: "English", de: "Deutsch" })
          .setValue(this.plugin.settings.language)
          .onChange(async (value) => {
            this.plugin.settings.language = value as Lang;
            await this.plugin.saveSettings();
          })
      );
    new Setting(containerEl).setName("About").setHeading();
    const about = containerEl.createEl("p", { cls: "setting-item-description" });
    about.appendText("Data: Catalogue of Life (synonyms) and GBIF (English names). Only the looked-up name is sent. Plugin by ");
    about.createEl("a", { text: "SaatPilot", href: "https://www.saatpilot.de" });
    about.appendText(".");
  }
}
