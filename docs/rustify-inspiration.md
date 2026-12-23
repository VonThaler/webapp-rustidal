# Rustify as inspiration

Source: [Davidonchik/rustify](https://github.com/Davidonchik/rustify) (MIT). Read: README, docs/screenshots, `rustify-core/src/{auth,login,login/dpapi}.rs`, `rustify/src/{instance,media,session}.rs`, `rustify-player/src/lib.rs`, `rustify-audio/src/playback.rs`.

Rustify is a native Spotify client with its own playback engine. rustidal is a TIDAL web-player shell, so we adopt patterns, not code, and keep TIDAL's official player and DRM.

## Adopted

| Area | Rustify pattern | rustidal application |
| --- | --- | --- |
| Behaviour | One running copy; a second launch focuses the open window (`instance.rs`) | Same: named mutex + focus/restore the existing window |
| Auth storage | Session secrets encrypted at rest with Windows DPAPI (keychain on macOS), zeroized buffers, plaintext migration, redacted `Debug`, ignore stale refresh replies | DPAPI-protect our own integration secrets (Last.fm/ListenBrainz/API token) in a separate file; never store TIDAL credentials or tokens ourselves |
| Auth flow | Device-flow OAuth against the service's own account page | Keep TIDAL's own OAuth page in the webview; never fake a flow or reuse TIDAL app client IDs |
| Media | SMTC/MPRIS/Now Playing integration, media keys, Discord Rich Presence | Media Session bridge and Discord RPC plugin, driven by TIDAL's own player state |
| Design | Layered translucent surfaces, restrained accent, content-first layout, rounded floating panels | Already reflected in `inject/base.css` tokens; keep single accent for active/progress only |

## Deliberately not adopted

- **Streaming/decryption code**: Rustify embeds PlayPlay resources (CC BY-NC-SA 4.0) and implements its own playback pipeline. rustidal does not extract streams or touch DRM; playback stays in TIDAL's official web player under WebView2/Widevine.
- **Their login implementation**: different service, different client IDs. We never read or log TIDAL passwords or tokens, and never hardcode client IDs from TIDAL apps.
- **Assets/branding**: no logos, icons, fonts or screenshots are copied.
- **Separate native player**: rustidal keeps one window and one webview; enhancements hook the existing player instead.
