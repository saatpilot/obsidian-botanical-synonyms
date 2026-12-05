# Botanical Synonyms for Obsidian

Click any scientific plant name in your notes (e.g. *Nepeta cataria*, *Psophocarpus tetragonolobus*, *Mentha × piperita*) to see:

- the accepted name and taxonomic status,
- the plant family,
- all known synonyms (from the [Catalogue of Life](https://www.catalogueoflife.org)),
- English common names (from [GBIF](https://www.gbif.org)),
- links to both sources.

Made by [SaatPilot](https://www.saatpilot.de), an online seed shop from Germany. The same tool exists as a browser extension (Chrome, Firefox, Edge, Opera, Thunderbird): [github.com/saatpilot/botanical-synonyms](https://github.com/saatpilot/botanical-synonyms).

## How to use

- **Reading view:** detected plant names get a dotted underline. Click (or focus + Enter) to open the lookup window.
- **Command "Look up selected plant name":** select a name in the editor, or just put the cursor on it, and run the command from the command palette.
- **Command "List plant names in current note":** shows all detected plant names of the note; click one to look it up.
- **Settings:** turn underlining on/off, choose synonyms / English names / both, English or German labels.

Detection works offline with a bundled list of about 41,500 plant genera (Catalogue of Life). Code blocks, math and frontmatter are ignored.

## Network use and privacy

This plugin makes network requests **only when you look up a name**: the plant name (nothing else from your vault) is sent to

- `api.catalogueoflife.org` (Catalogue of Life, accepted names and synonyms), [terms](https://www.catalogueoflife.org/about/termsofuse)
- `api.gbif.org` (GBIF, English names, fallback matching), [terms](https://www.gbif.org/terms)

No account, no API key, no telemetry. Results are cached in memory for the session.

## Installation

From Obsidian: Settings → Community plugins → Browse → search "Botanical Synonyms". Manual: copy `main.js`, `manifest.json` and `styles.css` from the latest release into `<vault>/.obsidian/plugins/saatpilot-botanical-synonyms/`.

## Development

```bash
npm install
npm run build   # type-check + bundle to main.js
npm test        # smoke test against the live APIs (needs jsdom)
```

## License

MIT © [SaatPilot](https://www.saatpilot.de)
