// The in-Foundry importer: point it at your own rulebook PDF and it builds the world
// compendiums of demons, skills, Magatama and gear, and the character options.
// Everything runs in the client: the PDF is read in memory via Foundry's own bundled
// pdf.js and never uploaded.
//
// Write discipline:
//   * A failed or cancelled import writes nothing. The whole PDF is parsed and
//     verified in memory first; packs are touched only after verification passes.
//   * Re-import is confirm-then-replace. The world pack is source data; user
//     customizations belong on documents dragged out of it, which are never touched.
//   * Everything the build could not express is said out loud in the report.

import { importPageIndices, parseAndVerify } from "./import-plan.mjs";
import { loadPdfjs, extractPages, withPdfDocument, detectPageShift, pageWords } from "./extract.mjs";
import { replaceImportedPacks, importRunning } from "./pack-write.mjs";
import { buildDemonSystem, buildDemonSkills, loadDemonStats } from "../helpers/compendium.mjs";
import { buildMagatamaSystem } from "../helpers/magatama-compendium.mjs";
import { buildSkillSystem, skillPackEntries, skillKey } from "../helpers/skill-compendium.mjs";
import { buildGearItemPayloads } from "../helpers/gear-compendium.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

// The world packs, in write order — declared once in helpers/onboarding.mjs, which
// also creates them empty at first launch, so a pack cannot exist in one place and not
// the other. Deleting and recreating them together keeps a re-import atomic from the
// user's point of view: either every pack is the new import or none is.
import { PACK_DEFS as PACKS, packsWithContent } from "../helpers/onboarding.mjs";
import { formatText, htmlText } from "../helpers/text.mjs";

const WRITE_CHUNK = 25;

export default class SMTImporterApp extends HandlebarsApplicationMixin(ApplicationV2) {

  static DEFAULT_OPTIONS = {
    id: "smt-importer",
    tag: "section",
    window: { title: "SMT.Importer.Title", resizable: true },
    position: { width: 520, height: "auto" },
    classes: ["smt-importer"],
    actions: {
      chooseFile: SMTImporterApp.#onChooseFile,
      runImport: SMTImporterApp.#onRunImport,
      copyReport: SMTImporterApp.#onCopyReport
    }
  };

  static PARTS = {
    body: { template: "systems/smt-rpg/templates/importer/importer.hbs" }
  };

  /** @type {File|null} the picked PDF; read only on Import. */
  #file = null;

  /** UI state: idle | working | done | failed. Drives which panel renders. */
  #state = "idle";

  #status = "";
  #report = [];

  async _prepareContext() {
    return {
      state: this.#state,
      fileName: this.#file?.name ?? "",
      hasFile: !!this.#file,
      working: this.#state === "working",
      status: this.#status,
      report: this.#report
    };
  }

  // The visible button proxies to a hidden <input type="file"> so the picker styling
  // stays native. The input's change handler is bound per render.
  _onRender(context, options) {
    super._onRender?.(context, options);
    const input = this.element.querySelector("input[type=file]");
    input?.addEventListener("change", () => {
      // The file belongs to the import in progress until it ends.
      if (this.#state === "working") return;
      this.#file = input.files?.[0] ?? null;
      this.render();
    });
  }

  static #onChooseFile() {
    if (this.#state === "working") return;
    this.element.querySelector("input[type=file]")?.click();
  }

  // The report is the shareable diagnostic; a button beats fighting the app's
  // user-select rules for a 30-line list.
  static async #onCopyReport() {
    if (!this.#report.length) return;
    // The clipboard can be missing (a plain-HTTP host) or refused; say so rather than fail silently.
    try {
      if (!navigator.clipboard?.writeText) throw new Error("no clipboard");
      await navigator.clipboard.writeText(this.#report.join("\n"));
      ui.notifications.info(game.i18n.localize("SMT.Importer.Copied"));
    } catch (_error) {
      ui.notifications.warn(game.i18n.localize("SMT.Importer.CopyFailed"));
    }
  }

  static async #onRunImport() {
    if (!this.#file || this.#state === "working") return;
    // Another importer window on this client is mid-write: refuse before reading.
    if (importRunning()) {
      ui.notifications.warn(game.i18n.localize("SMT.Importer.ImportBusy"));
      return;
    }
    this.#state = "working";
    this.#report = [];
    // Show the working state (disabled controls, progress, status) before the work starts.
    await this.render();
    try {
      await this.#run();
      this.#state = "done";
    } catch (err) {
      // Every failure path lands here after having written nothing.
      this.#state = "failed";
      this.#report.push(err.message);
      console.error("smt-rpg | importer", err);
    }
    this.#status = "";
    this.render();
  }

  async #setStatus(text) {
    this.#status = text;
    const el = this.element.querySelector(".smt-importer-status");
    if (el) el.textContent = text;
    // Yield a frame so the status paints between async stages. A hidden tab gets no
    // frames, so a short timer settles the wait there and the import keeps going.
    await new Promise(r => { requestAnimationFrame(r); setTimeout(r, 50); });
  }

  #progress(done, total) {
    const percent = Math.round((done / total) * 100);
    const bar = this.element.querySelector(".smt-importer-bar");
    if (bar) bar.style.width = `${percent}%`;
    this.element.querySelector(".smt-importer-progress")?.setAttribute("aria-valuenow", String(percent));
  }

  async #run() {
    const i18n = game.i18n;

    // --- read + parse, all in memory ---------------------------------------
    await this.#setStatus(i18n.localize("SMT.Importer.Reading"));
    const buffer = await this.#file.arrayBuffer();

    let pdfjs;
    try {
      pdfjs = await loadPdfjs();
    } catch (err) {
      throw new Error(i18n.localize("SMT.Importer.NoPdfjs"));
    }
    const indices = importPageIndices();
    const maxIndex = Math.max(...indices);

    // The loaded document is released whether extraction succeeds or throws.
    const { pages, splitTotal, rotatedTotal } = await withPdfDocument(pdfjs, buffer, async doc => {
      // Place the printing by its folios first: the corrected printings run one page
      // behind the first. A PDF whose page numbers are not where the book prints them
      // is not the book.
      const shift = await detectPageShift(async i => (await pageWords(await doc.getPage(i + 1))).words, doc.numPages);
      if (shift === null) throw new Error(i18n.localize("SMT.Importer.NoFolios"));
      // A PDF that does not even have the pages cannot be the book. Refuse before
      // reading the rest.
      if (doc.numPages < maxIndex - shift + 1) {
        throw new Error(i18n.format("SMT.Importer.WrongPdf",
          { pages: doc.numPages, needed: maxIndex - shift + 1 }));
      }

      await this.#setStatus(i18n.localize("SMT.Importer.Extracting"));
      return extractPages(doc, indices, (done, total) => {
        this.#progress(done, total);
        if (done % 10 === 0) {
          this.#status = i18n.format("SMT.Importer.Page", { done, total });
          const el = this.element.querySelector(".smt-importer-status");
          if (el) el.textContent = this.#status;
        }
      }, shift);
    });

    await this.#setStatus(i18n.localize("SMT.Importer.Parsing"));
    // Parse and verify all of it; a failure anywhere has written nothing.
    await this.#setStatus(i18n.localize("SMT.Importer.Verifying"));
    const { demons, magatama, ignored, skills, consumables, gear, characterOptions, errs, warns } = parseAndVerify(pages);
    if (errs.length) {
      // The shareable diagnostic: every error verbatim, count first. This is the
      // wrong-PDF path and the layout-drift path; both refuse rather than half-import.
      // The full list also goes to the console — the first live refusal was
      // undebuggable because the rendered list was the only copy anywhere.
      console.warn(`smt-rpg | importer verification failed with ${errs.length} problem(s):`);
      for (const e of errs) console.warn("smt-rpg |   " + e);
      this.#report = [
        i18n.format("SMT.Importer.VerifyFailed", { count: errs.length }),
        ...errs.slice(0, 30),
        ...(errs.length > 30 ? [i18n.format("SMT.Importer.MoreProblems", { count: errs.length - 30 })] : []),
        i18n.localize("SMT.Importer.NothingWritten")
      ];
      throw new Error(i18n.localize("SMT.Importer.Refused"));
    }

    // --- confirm-then-replace, across every pack together -------------------
    // Only packs that actually hold something prompt. The four are created empty at
    // first launch (helpers/onboarding.mjs), and asking a first-time user to confirm
    // the replacement of four empty packs it made itself is a scary dialog about
    // nothing — while a real re-import over real data still asks, every time.
    const existing = PACKS.map(p => game.packs.get(`world.${p.name}`)).filter(Boolean);
    const populated = packsWithContent(existing.map(p => ({ pack: p, count: p.index?.size ?? 0 })))
      .map(e => e.pack);
    if (populated.length) {
      const confirmed = await foundry.applications.api.DialogV2.confirm({
        window: { title: i18n.localize("SMT.Importer.ReplaceTitle") },
        content: `<p>${formatText("SMT.Importer.ReplaceBody",
          { packs: populated.map(p => `"${p.metadata.label}"`).join(", ") })}</p>`
      });
      if (!confirmed) throw new Error(i18n.localize("SMT.Importer.Cancelled"));
    }
    // --- build payloads (still nothing written) -----------------------------
    const caveats = [];
    const demonPayloads = demons.map(stats => {
      const names = new Set(stats.skills.map(s => skillKey(s.name)));
      const sourceStatblock = { ...stats, skillDefinitions: skills.filter(s => names.has(skillKey(s.name))) };
      const { system, affinity, anomalies } = buildDemonSystem(stats);
      if (affinity.unparsed.length) {
        caveats.push(`${stats.name}: affinities not applied: "${affinity.unparsed[0]}"`);
      }
      for (const a of anomalies) caveats.push(`${stats.name}: book prints ${a} — kept as printed`);
      return { name: stats.name, type: "demon", system,
        items: buildDemonSkills(stats, { listedSkills: skills }),
        flags: { "smt-rpg": { sourceStatblock } } };
    });
    const magatamaPayloads = magatama.map(entry => {
      const { system, grant } = buildMagatamaSystem(entry);
      if (grant.unparsed.length) {
        caveats.push(`${entry.name}: grant not applied: "${grant.unparsed[0]}"`);
      }
      return { name: entry.name, type: "magatama", system };
    });
    const skillPayloads = skillPackEntries(skills, demons).map(entry =>
      ({ name: entry.name, type: "skill", system: buildSkillSystem(entry) }));
    const { payloads: gearPayloads, caveats: gearCaveats } =
      buildGearItemPayloads(consumables, gear);
    caveats.push(...gearCaveats);

    // --- write, pack by pack ------------------------------------------------
    const jobs = [
      [PACKS[0], "Actor", demonPayloads],
      [PACKS[1], "Item", magatamaPayloads],
      [PACKS[2], "Item", skillPayloads],
      [PACKS[3], "Item", gearPayloads],
    ];
    await this.#setStatus(i18n.localize("SMT.Importer.CreatingPack"));
    const written = await replaceImportedPacks(jobs, { chunkSize: WRITE_CHUNK,
      afterWrite: () => game.settings.set("smt-rpg", "characterOptions", characterOptions),
      progress: async (pack, done, total) => {
        this.#progress(done, total);
        await this.#setStatus(i18n.format("SMT.Importer.Writing", { pack: pack.metadata.label, done, total }));
      } });
    const summaries = written.map((pack, i) => i18n.format("SMT.Importer.PackSummary",
      { count: jobs[i][2].length, pack: pack.metadata.label }));

    await loadDemonStats({ refresh: true });
    const { loadMagatamaStats } = await import("../helpers/magatama-compendium.mjs");
    await loadMagatamaStats({ refresh: true });
    // --- report -------------------------------------------------------------
    this.#report = [i18n.format("SMT.Importer.Done", { summary: summaries.join(", ") })];
    this.#report.push(i18n.localize("SMT.Importer.StarterScheduleNote"));
    if (warns.length) this.#report.push(...warns.map(w => i18n.format("SMT.Importer.AsPrinted", { note: w })));
    if (caveats.length) this.#report.push(...caveats);
    if (ignored.length) {
      this.#report.push(i18n.format("SMT.Importer.IgnoredFurniture", { count: ignored.length }));
    }
    if (splitTotal) {
      this.#report.push(i18n.format("SMT.Importer.SplitNote", { count: splitTotal }));
    }
    if (rotatedTotal) {
      this.#report.push(i18n.format("SMT.Importer.RotatedNote", { count: rotatedTotal }));
    }
    if (CONFIG.SMT.debug) console.log("smt-rpg | importer report", this.#report);
  }
}
