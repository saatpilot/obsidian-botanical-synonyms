(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.SaatPilotDetect = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  // Epithets that are ordinary words, not Latin. Real epithets such as
  // major, alba, officinalis, vulgaris, sativa stay detectable.
  const STOPWORDS = new Set(
    (
      "about above account after again all also am among an and annual another any are " +
      "area areas around as at autumn back be because been before below best between " +
      "biennial blog blue book books brown but button buy by can cart chapter china " +
      "chrome click close color colour colors colours com contact cookie cookies " +
      "copyright county data day days der die das dem den des download during east " +
      "edit eight email english error errors europe family fern fig file files " +
      "firefox first five flower flowers for form four free from fruit fruits full " +
      "garden genera genus german google great green grow growing grown half has " +
      "have he help her here high his home house how html http https i if image " +
      "images in india info into is island it its japan just language large last " +
      "leaf leaves left length less level link links list lists loading login long low " +
      "many march may me menu month months more most mountain much my name names " +
      "near new news next nine no north not note now number of off old on one " +
      "online only open or orange order orders other our out over page pages park " +
      "parks part parts pdf people perennial photo photos pink plant plants please " +
      "policy previous price privacy purple read red review reviews right river " +
      "road root roots rose safari save search season second section seed seeds " +
      "see seven share shop show site sites six size sizes small so soil some " +
      "source south spring state status stock store street summer support system " +
      "table ten terms text than thank thanks that the their them then there these " +
      "they this those three through time times title to today tomorrow tree trees " +
      "two type types under until up upload us use used using valley value variety " +
      "very video view was water we website week weeks well were west what when " +
      "where which while white who why will winter with within without world www " +
      "year years yellow yesterday you your " +
      "aber als am auch auf aus bei bitte eine einem einen einer eines für haben " +
      "hat hier im ist jetzt kann mehr mit nach nicht noch nur oder sich sie sind " +
      "und vom von vor warum was wenn werden wird zu zum zur " +
      "apple bean pea corn tomato potato pepper onion garlic cabbage lettuce " +
      "cucumber melon berry mint basil sage thyme madness browser city wolf"
    ).split(/\s+/)
  );

  const SENTENCE_WORDS = new Set(
    (
      "The This That These Those When Where While After Before During Within Without " +
      "Today However Therefore Although Because Since Until Under Over Into From With " +
      "And But For Not Also Such Some Many Most Other Another Its His Her Their Our " +
      "Your About Above Across Against Along Among Around Behind Below Besides Between " +
      "Beyond Despite Except Inside Near Off Onto Outside Through Throughout Toward " +
      "Towards Unlike Upon Versus Via According Additionally Finally Furthermore " +
      "Meanwhile Moreover Nevertheless Nonetheless Otherwise Similarly Subsequently " +
      "Thus Yet Please Click Read See Note Figure Table Chapter Section Page Source " +
      "Photo Image Copyright All Rights Reserved In On At By To As It We He An Or If " +
      "So No Do My Der Die Das Ein Eine Und Oder Aber Mit Von Für Auf Ist Sind " +
      "Tomaten Tomate Pflanze Pflanzen Samen Saatgut"
    ).split(/\s+/)
  );

  const SKIP_TAGS = new Set([
    "SCRIPT",
    "STYLE",
    "NOSCRIPT",
    "TEXTAREA",
    "INPUT",
    "SELECT",
    "OPTION",
    "TEMPLATE",
    "CANVAS",
    "IFRAME",
    "OBJECT",
    "EMBED",
    "SVG",
    "MATH",
    "HEAD",
    "TITLE",
  ]);

  const INLINE_TAGS = new Set([
    "A",
    "ABBR",
    "ACRONYM",
    "B",
    "BDI",
    "BDO",
    "BIG",
    "CITE",
    "CODE",
    "DEL",
    "DFN",
    "EM",
    "FONT",
    "I",
    "INS",
    "KBD",
    "LABEL",
    "MARK",
    "Q",
    "S",
    "SAMP",
    "SMALL",
    "SPAN",
    "STRONG",
    "SUB",
    "SUP",
    "TIME",
    "TT",
    "U",
    "VAR",
    "WBR",
  ]);

  const RANK_RE = /^(\s+)(subsp\.|ssp\.|subspecies|var\.|variety|subvar\.|f\.|forma)(\s+)([a-z]{3,}(?:-[a-z]+)?)/;

  function isSkipped(element) {
    if (!element || element.nodeType !== 1) return true;
    if (element.id === "saatpilot-root") return true;
    if (element.dataset && element.dataset.saatpilotSkip === "true") return true;
    if (element.classList && element.classList.contains("saatpilot-taxon")) return true;
    if (SKIP_TAGS.has(element.tagName)) return true;
    if (element.isContentEditable) return true;
    return false;
  }

  function isBlockElement(element) {
    if (!element || element.nodeType !== 1) return false;
    if (element.tagName === "BR") return false;
    if (INLINE_TAGS.has(element.tagName)) return false;
    return true;
  }

  function readEpithet(text, index) {
    const hybrid = /^(\s+)([×x])(\s+)([a-z]{3,}(?:-[a-z]+)?)/.exec(text.slice(index));
    if (hybrid && !STOPWORDS.has(hybrid[4])) {
      return { end: index + hybrid[0].length, epithet: hybrid[4], hybrid: true };
    }
    const plain = /^(\s+)([a-z]{3,}(?:-[a-z]+)?)/.exec(text.slice(index));
    if (!plain || STOPWORDS.has(plain[2])) return null;
    return { end: index + plain[0].length, epithet: plain[2], hybrid: false };
  }

  function readRank(text, index) {
    const match = RANK_RE.exec(text.slice(index));
    if (!match || STOPWORDS.has(match[4])) return null;
    const raw = match[2].toLowerCase();
    let rank = raw;
    if (raw === "ssp." || raw === "subspecies") rank = "subsp.";
    else if (raw === "variety") rank = "var.";
    else if (raw === "forma") rank = "f.";
    return { end: index + match[0].length, rank, epithet: match[4] };
  }

  function consumeAuthor(text, index) {
    let cursor = index;
    let accepted = false;
    const paren = /^\s+\(([^)]{1,80})\)/.exec(text.slice(cursor));
    if (paren && /^[A-Z]/.test(paren[1].trim())) {
      cursor += paren[0].length;
      accepted = true;
    }
    for (let guard = 0; guard < 8; guard += 1) {
      const rest = text.slice(cursor);
      const connector = /^\s*(?:,|&|ex|et)\s+/.exec(rest);
      if (connector && accepted && /^[A-Z]/.test(rest.slice(connector[0].length))) {
        cursor += connector[0].length;
        continue;
      }
      const token = /^\s+([A-Z][A-Za-z.\-]{0,24})/.exec(rest);
      if (!token) break;
      const word = token[1];
      const bare = word.replace(/\./g, "");
      if (!bare || SENTENCE_WORDS.has(bare)) break;
      const abbreviated = word.endsWith(".") || word.includes(".");
      const continuation = accepted && /^[A-Z][a-z]{1,20}$/.test(word);
      if (!abbreviated && !continuation) break;
      cursor += token[0].length;
      accepted = true;
    }
    if (accepted) {
      const filius = /^\s+f\./.exec(text.slice(cursor));
      if (filius) cursor += filius[0].length;
    }
    return accepted ? cursor : index;
  }

  function findPlantNames(text, genera) {
    if (!text || !genera || typeof genera.has !== "function" || genera.size === 0) return [];
    const results = [];
    const genusRe = /\b[A-Z][a-z]{2,}(?:-[A-Z][a-z]+)?\b/g;
    let match;
    while ((match = genusRe.exec(text))) {
      const genus = match[0];
      if (!genera.has(genus)) continue;
      const epithet = readEpithet(text, match.index + genus.length);
      if (!epithet) continue;
      const after = text[epithet.end];
      if (after && /[A-Za-z]/.test(after)) continue;
      let end = epithet.end;
      const parts = [genus];
      if (epithet.hybrid) parts.push("×");
      parts.push(epithet.epithet);
      const rank = readRank(text, end);
      if (rank) {
        parts.push(rank.rank, rank.epithet);
        end = rank.end;
      }
      const authorEnd = consumeAuthor(text, end);
      results.push({
        start: match.index,
        end: authorEnd,
        lookupName: parts.join(" "),
        displayName: text.slice(match.index, authorEnd).replace(/\s+/g, " ").trim(),
      });
      genusRe.lastIndex = authorEnd;
    }
    return results;
  }

  function collectInline(block) {
    const segments = [];
    let text = "";
    function appendText(node) {
      const value = node.textContent || "";
      if (!value) return;
      segments.push({ node, start: text.length, end: text.length + value.length });
      text += value;
    }
    function appendGap() {
      segments.push({ node: null, start: text.length, end: text.length + 1 });
      text += " ";
    }
    function walk(element) {
      for (const child of element.childNodes) {
        if (child.nodeType === 3) {
          if (child.parentElement && isSkipped(child.parentElement)) continue;
          appendText(child);
        } else if (child.nodeType === 1) {
          if (child.tagName === "BR") {
            appendGap();
            continue;
          }
          if (isSkipped(child) || isBlockElement(child)) continue;
          walk(child);
        }
      }
    }
    walk(block);
    return { text, segments };
  }

  function replaceTextNodeWithWraps(node, ranges) {
    const text = node.textContent || "";
    const doc = node.ownerDocument;
    const fragment = doc.createDocumentFragment();
    let cursor = 0;
    for (const range of ranges) {
      if (range.start > cursor) fragment.appendChild(doc.createTextNode(text.slice(cursor, range.start)));
      const slice = text.slice(range.start, range.end);
      if (!slice.trim()) {
        fragment.appendChild(doc.createTextNode(slice));
        cursor = range.end;
        continue;
      }
      const span = doc.createElement("span");
      span.className = "saatpilot-taxon";
      span.dataset.saatpilotName = range.match.lookupName;
      span.dataset.saatpilotDisplay = range.match.displayName;
      span.setAttribute("role", "button");
      span.tabIndex = 0;
      span.textContent = text.slice(range.start, range.end);
      fragment.appendChild(span);
      cursor = range.end;
    }
    if (cursor < text.length) fragment.appendChild(doc.createTextNode(text.slice(cursor)));
    node.parentNode.replaceChild(fragment, node);
  }

  function applyMatches(segments, matches) {
    if (!matches.length) return;
    for (const segment of segments) {
      if (!segment.node || !segment.node.parentNode) continue;
      const local = [];
      for (const match of matches) {
        const start = Math.max(segment.start, match.start);
        const end = Math.min(segment.end, match.end);
        if (end > start) local.push({ start: start - segment.start, end: end - segment.start, match });
      }
      if (local.length) replaceTextNodeWithWraps(segment.node, local);
    }
  }

  function highlightBlock(block, genera) {
    if (!block || block.nodeType !== 1 || isSkipped(block)) return [];
    const collected = collectInline(block);
    const matches = findPlantNames(collected.text, genera);
    if (matches.length) applyMatches(collected.segments, matches);
    const children = [];
    for (const child of block.children) {
      if (isBlockElement(child) && !isSkipped(child)) children.push(child);
    }
    return children;
  }

  function highlightAll(root, genera) {
    if (!root || root.nodeType !== 1) return;
    const queue = [root];
    const seen = new Set();
    while (queue.length) {
      const block = queue.shift();
      if (!block || seen.has(block)) continue;
      seen.add(block);
      if (block.isConnected === false) continue;
      for (const child of highlightBlock(block, genera)) queue.push(child);
    }
  }

  function clearHighlights(root) {
    if (!root || !root.querySelectorAll) return;
    const spans = [...root.querySelectorAll("span.saatpilot-taxon")];
    for (const span of spans) {
      const text = span.ownerDocument.createTextNode(span.textContent || "");
      span.replaceWith(text);
    }
    if (typeof root.normalize === "function") root.normalize();
  }

  function nearestBlock(node, root) {
    let current = node && node.nodeType === 3 ? node.parentElement : node;
    while (current && current !== root.parentElement) {
      if (current === root) return root;
      if (!isSkipped(current) && isBlockElement(current)) return current;
      current = current.parentElement;
    }
    return root;
  }

  function createHighlighter(root, getGenera, isEnabled) {
    const pending = new Set();
    let timer = 0;
    let observing = false;
    const config = { childList: true, subtree: true, characterData: true };
    const view = root.ownerDocument && root.ownerDocument.defaultView;

    function pump() {
      if (!isEnabled()) {
        pending.clear();
        return;
      }
      const genera = getGenera();
      const started = Date.now();
      while (pending.size) {
        const block = pending.values().next().value;
        pending.delete(block);
        if (!block || block.isConnected === false) continue;
        const target = nearestBlock(block, root);
        for (const child of highlightBlock(target, genera)) pending.add(child);
        if (Date.now() - started > 12) {
          schedule();
          return;
        }
      }
    }

    function schedule() {
      if (timer) return;
      const run = () => {
        timer = 0;
        pump();
      };
      if (view && typeof view.requestIdleCallback === "function") {
        timer = view.requestIdleCallback(run, { timeout: 400 });
      } else {
        timer = setTimeout(run, 40);
      }
    }

    const observer = new (view || globalThis).MutationObserver((records) => {
      if (!isEnabled()) return;
      for (const record of records) {
        const target = record.target && record.target.nodeType === 1 ? record.target : record.target && record.target.parentElement;
        if (target && isSkipped(target)) continue;
        if (record.type === "childList") {
          for (const node of record.addedNodes) {
            if (node.nodeType === 1 && !isSkipped(node)) pending.add(node);
            else if (node.nodeType === 3 && node.parentElement && !isSkipped(node.parentElement)) pending.add(node.parentElement);
          }
        } else if (record.type === "characterData" && record.target.parentElement && !isSkipped(record.target.parentElement)) {
          pending.add(record.target.parentElement);
        }
      }
      if (pending.size) schedule();
    });

    return {
      start() {
        pending.add(root);
        schedule();
        if (!observing) {
          observer.observe(root, config);
          observing = true;
        }
      },
      stop() {
        if (observing) observer.disconnect();
        observing = false;
        pending.clear();
        if (timer && view && typeof view.cancelIdleCallback === "function") view.cancelIdleCallback(timer);
        if (timer) clearTimeout(timer);
        timer = 0;
        clearHighlights(root);
      },
      flushNow: pump,
    };
  }

  function loadGenusSet(raw) {
    if (typeof raw === "string") return new Set(raw.split("\n").filter(Boolean));
    if (Array.isArray(raw)) return new Set(raw);
    return new Set();
  }

  return {
    STOPWORDS,
    findPlantNames,
    highlightBlock,
    highlightAll,
    clearHighlights,
    createHighlighter,
    loadGenusSet,
    isSkipped,
  };
});
