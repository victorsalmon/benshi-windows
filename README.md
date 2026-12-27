# Benshi for Windows

A free volunteer project for restoring classic Japanese cinema. Benshi listens to a film on your PC and produces timed Japanese and English subtitle drafts. Check every line with a Japanese speaker. Old audio, period language and speaker roles can lead to convincing mistakes.

## Windows beta

This repository contains the standalone installer candidate. It is unsigned and has no approved installer release yet. The [project homepage](https://www.clocklobster.com/benshi/) may offer an earlier ZIP with different setup instructions. Never disable Windows security warnings.

1. On Windows 10 22H2 or Windows 11 x64, install the build into a new writable folder. Allow about 1 GB for the app. The installer includes the CPU runtimes. It does not need an administrator, GPU or existing Python, FFmpeg, WebView2 or Node installation. Windows must have .NET Framework 4.8.
2. Open Benshi.exe and choose **Set up models**. Use a dedicated local folder on a fixed drive other than C:. Review [model terms](MODEL-LICENSES.md) before confirming the approximately 35.7 GB download. Choose the same folder to resume interrupted transfers. Model files are verified by size and SHA-256. Plan for extra working space and enough memory for the largest model (about 21.4 GB) plus the OS and buffers.
3. Choose a film in a writable folder. Try the two-minute sample before the full run. A feature can take many hours. Shared mode leaves CPU time for other work. Checkpoints beside the film allow interrupted runs to resume.
4. Compare master.ja.srt and film.en.srt with the audio. Optional with-gaps tracks contain extra candidates.

Benshi also isolates vocals from the soundtrack and checks overlapping windows up to five seconds long. A two-speaker model separates competing voices within each window. Labels can swap between windows and do not identify a character. This adds CPU time. Run **Set up models** on an existing model folder to download the extra 307 MB, then redo the two-minute benchmark for a current estimate.

If present, **voices.en.srt** and **voices.ja.srt** contain separate review suggestions with approximate timings. These can include misheard lyrics, repetitions or incorrect speakers. Check them against the audio before importing anything. The main draft stays separate. See voice-review.json for the supporting observations and voice-readings.json for all passes. Use a subtitle editor for final corrections.

[Private feedback](https://www.clocklobster.com/benshi/feedback.html) accepts short authorized samples and corrected subtitles. See [privacy](PRIVACY.md).

For the folder installer, close the program and delete its installation folder to uninstall. For Store builds, use Windows Settings. Models, output folders and preferences under LocalAppData/Benshi remain separate. Only remove them if no longer needed.

## Build and test

On a Windows x64 build machine use PowerShell 7, Node 24, npm, Windows SDK, .NET Framework 4.8, tar and curl. Run from a fresh checkout in a short path.

~~~powershell
npm test
./packaging/build.ps1
./packaging/store.ps1
~~~

The installer build verifies pinned downloads, compiles the application and tests extraction to a new folder with system-only PATH. It does not start a GUI or download film models. The MSIX uses a development identity by default. See [signing](SIGNING.md) before distributing. Builds are unsigned unless signed in a separate release process. If an archive expires, update its URL and digest together through code review.

Benshi source is Apache-2.0, copyright Victor Salmon. Third-party tools and models retain their own licences. See NOTICE and LICENSE.

## Local build retention

Use PowerShell 7.3 or newer on Windows. The installer and Store packaging scripts share an exclusive lock. A successful installer smoke check promotes `out/BenshiSetup.exe`, `out/payload.sha256` and `out/runtime-current.zip` together. MakeAppx packs into a private stage before promoting `out/Benshi.msix`. Each changed package keeps one previous verified set in `out/.previous-Installer` or `out/.previous-Store`. Identical rebuilds leave that fallback intact. Failed builds may leave a private stage in `.cache` for manual recovery.

The first replacement of a complete pre-policy set keeps verified copies under `out/.legacy-Installer` or `out/.legacy-Store`, outside rotation. The original uniquely matched runtime ZIP stays in place. Incomplete or ambiguous sets require manual review. Keep the hidden receipt files with the corresponding packages. A modified receipt or package, links, unexpected previous files and pins block rotation. Put `.pin` or `.keep` in `out` or a previous slot, or append either extension to a package filename, before starting a build to hold its output. Keep signed release assets outside this local build tree.

Run `pwsh -NoProfile -File tests/retention.ps1` for isolated offline fixtures.
