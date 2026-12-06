# Graph Report - YouTube Cacher  (2026-12-06)

## Corpus Check
- 56 files · ~26,167 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 9 file(s) not represented in the graph (top: .zip 8, (none) 1)

## Summary
- 489 nodes · 1153 edges · 24 communities (15 shown, 9 thin omitted)
- Extraction: 98% EXTRACTED · 2% INFERRED · 0% AMBIGUOUS · INFERRED: 27 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- Background Message Dispatch
- records.ts
- player/index.tsx
- Content Script Overlay
- libraryService.ts
- Logger
- Native Host Downloader
- whereVideoId
- TypeScript Configuration
- Playback Tracking Controller
- Dev & Test Dependencies
- Runtime Package Dependencies
- Native Host Documentation
- Vite Build Configuration
- Icon Generation Script
- NPM Build Scripts
- Extension Icon Assets
- Filesystem Constraints
- Tailwind Vite Plugin
- @playwright/test
- chromeSecretStore
- @vitejs/plugin-react

## God Nodes (most connected - your core abstractions)
1. `AppDatabase` - 31 edges
2. `Program` - 27 edges
3. `VideoRepository` - 23 edges
4. `dispatch()` - 22 edges
5. `VideoRecord` - 21 edges
6. `assertVideoId()` - 20 edges
7. `App()` - 19 edges
8. `ValidationError` - 19 edges
9. `getDatabase()` - 18 edges
10. `compilerOptions` - 18 edges

## Surprising Connections (you probably didn't know these)
- `Extension Icon 16x16` --conceptually_related_to--> `YouTube Cacher Master App Icon`  [INFERRED]
  public/icons/16.png → Icon.png
- `Extension Icon 32x32` --conceptually_related_to--> `YouTube Cacher Master App Icon`  [INFERRED]
  public/icons/32.png → Icon.png
- `Extension Icon 48x48` --conceptually_related_to--> `YouTube Cacher Master App Icon`  [INFERRED]
  public/icons/48.png → Icon.png
- `Local Video Player HTML Entry` --conceptually_related_to--> `Local Playback`  [INFERRED]
  src/player/index.html → native-host/README.md
- `Dashboard HTML Entry (YouTube Cacher Library)` --conceptually_related_to--> `Extension Dashboard`  [INFERRED]
  src/dashboard/index.html → native-host/README.md

## Import Cycles
- None detected.

## Communities (24 total, 9 thin omitted)

### Community 0 - "Background Message Dispatch"
Cohesion: 0.08
Nodes (42): dispatch(), fail(), isRequest(), ok(), requireExtension(), settingsView(), YOUTUBE_HOSTS, ALLOWED_EXTENSIONS (+34 more)

### Community 1 - "records.ts"
Cohesion: 0.05
Nodes (49): vitest, bootstrap(), activeVideoByTab, createAlarm(), db, ensureReady(), handleNavigation(), logger (+41 more)

### Community 2 - "player/index.tsx"
Cohesion: 0.16
Nodes (15): App(), accumulate(), checkAudioTrack(), flushReport(), handleAudioUnsupported(), handleHotkey(), isPlayingVisible(), fallback (+7 more)

### Community 3 - "Content Script Overlay"
Cohesion: 0.12
Nodes (31): applyDownloadStatus(), attachUnderlyingVideoGuard(), ensureControlStyles(), ensureDownloadPolling(), fallbackToYouTube(), fetchDownloadStatus(), findPlayerHost(), getExtensionOrigin() (+23 more)

### Community 4 - "libraryService.ts"
Cohesion: 0.07
Nodes (51): react-dom, nativeRequest(), App(), changeFolder(), confirmFolderInChrome(), handleDeleteVideo(), reconnect(), refresh() (+43 more)

### Community 5 - "Logger"
Cohesion: 0.21
Nodes (6): DispatchDependencies, Logger, LogLevel, redact(), redactString(), LogRepository

### Community 8 - "TypeScript Configuration"
Cohesion: 0.10
Nodes (19): compilerOptions, baseUrl, forceConsistentCasingInFileNames, isolatedModules, jsx, lib, module, moduleResolution (+11 more)

### Community 9 - "Playback Tracking Controller"
Cohesion: 0.10
Nodes (28): ContentControllerDeps, createContentController(), accumulate(), attachVideoListeners(), flush(), isPlayingVisible(), onMediaStateChange(), syncRoute() (+20 more)

### Community 10 - "Dev & Test Dependencies"
Cohesion: 0.13
Nodes (15): devDependencies, playwright@^1.65.2, tailwindcss@^4.3.5, @types/chrome@^0.3.9, @types/node@^26.6.11, @types/react-dom@^19.3.0, typescript@^5.9.3, vite@^8.4.1 (+7 more)

### Community 12 - "Runtime Package Dependencies"
Cohesion: 0.16
Nodes (13): dependencies, dexie@^4.4.7, react@^19.3.1, react-dom@^19.3.1, description, @types/react@^19.3.3, name, private (+5 more)

### Community 13 - "Native Host Documentation"
Cohesion: 0.13
Nodes (14): Extension Dashboard, .youtube-cacher-folder-id Marker, IndexedDB, Local Playback, MV3 Extension, YouTube Cacher native download helper (Windows), Chrome Native Messaging Bridge, yt-dlp.exe (+6 more)

### Community 14 - "Vite Build Configuration"
Cohesion: 0.36
Nodes (3): vite, extensionHtmlPlugin(), sourceAlias

### Community 15 - "Icon Generation Script"
Cohesion: 0.18
Nodes (7): outputDir, root, sizes, sourceIcon, manifest, pkg, root

### Community 16 - "NPM Build Scripts"
Cohesion: 0.25
Nodes (8): scripts, build, check, icons, prebuild, test, test:e2e, typecheck

### Community 17 - "Extension Icon Assets"
Cohesion: 0.43
Nodes (7): Three-Tier Database Cache Stack Symbol, YouTube Cacher Master App Icon, YouTube Red Rounded Container and Play Badge, Extension Icon 128x128, Extension Icon 16x16, Extension Icon 32x32, Extension Icon 48x48

## Knowledge Gaps
- **8 isolated node(s):** `Chrome Native Messaging Bridge`, `yt-dlp.exe`, `icons/32.png (Player Icon)`, `Extension Icon 16x16`, `Extension Icon 32x32` (+3 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 156 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **9 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `vitest` connect `records.ts` to `Background Message Dispatch`, `player/index.tsx`, `Content Script Overlay`, `libraryService.ts`, `Playback Tracking Controller`, `Dev & Test Dependencies`, `Runtime Package Dependencies`, `Vite Build Configuration`?**
  _High betweenness centrality (0.096) - this node is a cross-community bridge._
- **Are the 3 inferred relationships involving `dispatch()` (e.g. with `.addWatchTime()` and `.recordOpen()`) actually correct?**
  _`dispatch()` has 3 INFERRED edges - model-reasoned connections that need verification._
- **What connects `Chrome Native Messaging Bridge`, `yt-dlp.exe`, `icons/32.png (Player Icon)` to the rest of the system?**
  _8 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Background Message Dispatch` be split into smaller, more focused modules?**
  _Cohesion score 0.07948568088836938 - nodes in this community are weakly interconnected._
- **Why does `dexie` connect `Runtime Package Dependencies` to `records.ts`?**
  _High betweenness centrality (0.037) - this node is a cross-community bridge._
- **Should `records.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.05154320987654321 - nodes in this community are weakly interconnected._
- **Why does `react` connect `Runtime Package Dependencies` to `player/index.tsx`, `libraryService.ts`?**
  _High betweenness centrality (0.037) - this node is a cross-community bridge._