# Graph Report - YouTube Cacher  (2026-12-06)

## Corpus Check
- Corpus is ~24,289 words - fits in a single context window. You may not need a graph.

## Summary
- 469 nodes · 1103 edges · 21 communities (16 shown, 5 thin omitted)
- Extraction: 98% EXTRACTED · 2% INFERRED · 0% AMBIGUOUS · INFERRED: 27 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- Background Message Dispatch
- Service Worker & Database
- Local Library & Player
- Content Script Overlay
- Dashboard & Popup UI
- Extension Messaging Types
- Native Host Downloader
- Video Validation & Metadata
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

## God Nodes (most connected - your core abstractions)
1. `AppDatabase` - 28 edges
2. `Program` - 27 edges
3. `dispatch()` - 22 edges
4. `VideoRecord` - 20 edges
5. `VideoRepository` - 20 edges
6. `ValidationError` - 19 edges
7. `App()` - 18 edges
8. `assertVideoId()` - 18 edges
9. `compilerOptions` - 18 edges
10. `getDatabase()` - 17 edges

## Surprising Connections (you probably didn't know these)
- `Popup HTML Entry (YouTube Cacher)` --conceptually_related_to--> `MV3 Extension`  [INFERRED]
  src/popup/index.html → native-host/README.md
- `Dashboard HTML Entry (YouTube Cacher Library)` --conceptually_related_to--> `Extension Dashboard`  [INFERRED]
  src/dashboard/index.html → native-host/README.md
- `Extension Icon 16x16` --conceptually_related_to--> `YouTube Cacher Master App Icon`  [INFERRED]
  public/icons/16.png → Icon.png
- `Extension Icon 32x32` --conceptually_related_to--> `YouTube Cacher Master App Icon`  [INFERRED]
  public/icons/32.png → Icon.png
- `Extension Icon 48x48` --conceptually_related_to--> `YouTube Cacher Master App Icon`  [INFERRED]
  public/icons/48.png → Icon.png

## Import Cycles
- None detected.

## Communities (21 total, 5 thin omitted)

### Community 0 - "Background Message Dispatch"
Cohesion: 0.08
Nodes (36): vitest, dispatch(), DispatchDependencies, fail(), isRequest(), ok(), requireExtension(), settingsView() (+28 more)

### Community 1 - "Service Worker & Database"
Cohesion: 0.06
Nodes (33): bootstrap(), activeVideoByTab, createAlarm(), db, ensureReady(), handleNavigation(), logger, mediaRuleLocks (+25 more)

### Community 2 - "Local Library & Player"
Cohesion: 0.09
Nodes (36): ALLOWED_EXTENSIONS, chooseLibraryFolder(), DirectoryPickerOptionsLocal, DirectoryPickerWindow, FolderVerificationResult, getSavedLibrary(), hasAvailableLocalVideo(), isAudioCachePath() (+28 more)

### Community 3 - "Content Script Overlay"
Cohesion: 0.12
Nodes (31): applyDownloadStatus(), attachUnderlyingVideoGuard(), ensureControlStyles(), ensureDownloadPolling(), fallbackToYouTube(), fetchDownloadStatus(), findPlayerHost(), getExtensionOrigin() (+23 more)

### Community 4 - "Dashboard & Popup UI"
Cohesion: 0.10
Nodes (22): nativeRequest(), App(), changeFolder(), confirmFolderInChrome(), reconnect(), refresh(), refreshLiveStats(), saveDownloadSettings() (+14 more)

### Community 5 - "Extension Messaging Types"
Cohesion: 0.09
Nodes (27): NativeReply, BackgroundError, callBackground(), ClientRequest, ClientRequestMap, DownloadStartResult, Envelope, FailureResponse (+19 more)

### Community 7 - "Video Validation & Metadata"
Cohesion: 0.17
Nodes (20): deleteRelativeFile(), extensionFor(), importLocalVideo(), VideoListQuery, VideoListResult, VideoMetadataInput, VideoRecord, assertByteCount() (+12 more)

### Community 8 - "TypeScript Configuration"
Cohesion: 0.10
Nodes (19): compilerOptions, baseUrl, forceConsistentCasingInFileNames, isolatedModules, jsx, lib, module, moduleResolution (+11 more)

### Community 9 - "Playback Tracking Controller"
Cohesion: 0.22
Nodes (15): ContentControllerDeps, createContentController(), accumulate(), attachVideoListeners(), flush(), isPlayingVisible(), onMediaStateChange(), syncRoute() (+7 more)

### Community 10 - "Dev & Test Dependencies"
Cohesion: 0.11
Nodes (17): devDependencies, playwright@^1.65.2, @playwright/test@^1.65.2, @types/chrome@^0.3.9, @types/node@^26.6.11, @types/react@^19.3.3, @types/react-dom@^19.3.0, typescript@^5.9.3 (+9 more)

### Community 12 - "Runtime Package Dependencies"
Cohesion: 0.16
Nodes (14): dependencies, dexie@^4.4.7, react@^19.3.1, react-dom@^19.3.1, description, tailwindcss@^4.3.5, name, private (+6 more)

### Community 13 - "Native Host Documentation"
Cohesion: 0.18
Nodes (10): Extension Dashboard, .youtube-cacher-folder-id Marker, IndexedDB, Local Playback, MV3 Extension, YouTube Cacher native download helper (Windows), Chrome Native Messaging Bridge, yt-dlp.exe (+2 more)

### Community 14 - "Vite Build Configuration"
Cohesion: 0.27
Nodes (5): @vitejs/plugin-react@^6.3.1, vite, @vitejs/plugin-react, extensionHtmlPlugin(), sourceAlias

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
- **8 isolated node(s):** `Chrome Native Messaging Bridge`, `yt-dlp.exe`, `icons/32.png (Dashboard Icon)`, `icons/32.png (Player Icon)`, `icons/32.png (Popup Icon)` (+3 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 148 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **5 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `vitest` connect `Background Message Dispatch` to `Local Library & Player`, `Content Script Overlay`, `Dashboard & Popup UI`, `Playback Tracking Controller`, `Dev & Test Dependencies`, `Runtime Package Dependencies`, `Vite Build Configuration`?**
  _High betweenness centrality (0.088) - this node is a cross-community bridge._
- **Are the 3 inferred relationships involving `dispatch()` (e.g. with `.addWatchTime()` and `.recordOpen()`) actually correct?**
  _`dispatch()` has 3 INFERRED edges - model-reasoned connections that need verification._
- **What connects `Chrome Native Messaging Bridge`, `yt-dlp.exe`, `icons/32.png (Dashboard Icon)` to the rest of the system?**
  _8 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Background Message Dispatch` be split into smaller, more focused modules?**
  _Cohesion score 0.0750151240169389 - nodes in this community are weakly interconnected._
- **Why does `dexie` connect `Runtime Package Dependencies` to `Background Message Dispatch`?**
  _High betweenness centrality (0.042) - this node is a cross-community bridge._
- **Should `Service Worker & Database` be split into smaller, more focused modules?**
  _Cohesion score 0.06233766233766234 - nodes in this community are weakly interconnected._
- **Why does `react` connect `Runtime Package Dependencies` to `Local Library & Player`, `Dashboard & Popup UI`?**
  _High betweenness centrality (0.041) - this node is a cross-community bridge._