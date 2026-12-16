# A simple similar image finding tool

[English](README.md) | [中文](README.zh-CN.md)

An easy-to-use similar image finder

## Features

- Directory-based image similarity compare
- Auto grouping and auto selecting
- Similar image download and permanent deletion in browser and desktop modes
- Built-in image preview

## Quick start

### Environment

- windows 10+
- Node.js 20+
- npm

### To run

```
git clone https://github.com/SSSSShogun/A-Simple-Similar-Image-Finding-Tool-With-Web-UI.git

cd image-similarity

npm install

npm run build

npm start

Vist http://localhost:3000 on your browser
```

### Portable desktop build

```
npm install
npm run release
```

The Windows release uses the .NET Framework 4.x compiler included with Windows to build an outer launcher; the .NET SDK is not required. Keep `SimilarImageFinder-<version>-portable.exe` and `SimilarImageFinder-payload.exe` together in any accessible directory and double-click the versioned portable exe. Do not move or rename the payload on its own. `Start-SimilarImageFinder.cmd` is only an optional compatibility entry point.

The launcher tries the standard Chromium sandbox first. If the app exits abnormally before it reports ready, the launcher retries once with `--no-sandbox` and remembers that result. Passing `--no-sandbox` explicitly selects that mode immediately. User data, Chromium caches, logs and window state are stored only in the selected ordinary user directory; temporary files and extracted runtime files use the system temporary directory. The launcher never creates `user-data`, `temp` or any other runtime files beside the executable. If neither ordinary user directories nor the system temporary directory are writable, it reports an error and exits. Logs default to `%APPDATA%\Similar Image Finder\logs\main.log`, and launcher state defaults to `%LOCALAPPDATA%\Similar Image Finder`. Run `npm run test:launcher` and `npm run test:window-state` for these regressions. The current binaries are unsigned.

### Language

The desktop app supports Simplified Chinese (`zh-CN`) and English (`en-US`). On first launch it follows the system language: `zh-*` uses Chinese resources, `en-*` uses English, and other languages fall back to English. Clicking the existing language abbreviation at the top of the interface remains the only switch and saves that explicit choice. The preference is stored in `%APPDATA%\Similar Image Finder\language-state.json`; after exiting the app, delete that file to return to following the system language. A damaged or invalid state file falls back to system detection without blocking startup. Browser mode keeps its existing browser-language detection and does not read or write this desktop preference.

### How to use

#### Input are

![input](./docs/input.png)

- Click "add folder" to add directories. Folders added at runtime last until the app exits.
- Click menu icon to reveal added folders
- Click language abbrev to switch between CHN/ENG

#### Result area

![result](./docs/result.png)

- Use "config" button to adjust sampling size and similarity threshold
- Use "Calculate" to start comparing
- Click the check box of a similar img to mark them as selected
- use "Auto-select" to auto mark the similar images
- use "Clear" to unmark all images
- "Download" will download all selected images
- "Delete" permanently removes selected images without using the recycle bin. It requires explicit confirmation and cannot be undone. Browser and desktop modes use the same deletion behavior.

## Performance

Rig：14700k@4.8Ghz with HT off，32GB DDR4@3866Mhz；Tool uses up to 8 workers

- Approx 100MB mem used when no images are loaded
- Loading 2225 images (6.2GB total). It takes around 10s to create all thumbnails; P-core fully used, E-core has less than half utilisation. Mem usage went to around 400MB
- Calculating similarity with 128 sampling sise (max) takes around 40s, core utilisation is similar to above. Mem usage slightly increased

BTW: The default power setting MIGHT make wokers run on E-core (AMD YES!), changing power setting or bringing the terminal to front would address it.

## License

MIT License
