![quite.space: the connection stays yours. Maya and Finn plan a canoe trip in a shared chat.](docs/screens/field-tapes/cover.webp)

[**Download**](#download) · [**Try Talk**](https://quite.space/#demo) · [Run from source](#run-from-source) · [Guide](https://quite.space/docs/) · [По-русски](https://quite.space/ru/docs/) · [Releases](https://github.com/drrainlab/quite.space/releases) · [quite.space](https://quite.space/)

**Quite Space is a local-first messenger.** You keep your history on your
devices. Invite someone with a link or five words, without registering an
account or giving out a phone number.

A space can start as a conversation about taking a canoe out at dusk.
By the time you get back, it can hold the route, a recording of the crossing
and a note about the exact second the dock started to sing.

## Field tapes

### One evening, three conversations

Maya flashes a light across the lake. You send a spark back.
In Quite, a reaction moves through the message itself. We call it a *resonance*.

[![Talk in motion: a spark lights up the lake, a heart rises over the greenhouse and the studio photo pulses twice.](docs/screens/field-tapes/talk-in-motion.gif)](https://quite.space/#demo)

[Try all six reactions in the interactive demo](https://quite.space/#demo).
These conversations are staged. Nothing you tap is sent to anyone.

### Out of cell range

Maya is on the other shore. With a LoRa board at each end, you can find
each other, exchange an invitation and send short messages without internet.
Leave the photos and recordings for Wi-Fi or an internet connection.

![The radio view reports a link to Maya. An enclosed radio with a single antenna sits on the dock at sunset.](docs/screens/field-tapes/radio.webp)

**Tested on hardware:** two Heltec WiFi LoRa 32 V3 boards running **RNode**
firmware, with LAN and internet off. We exchanged an invitation and text in
both directions on the bench. **Meshtastic is experimental.** Its driver
can connect to a board, but we haven't verified that whole exchange on
physical Meshtastic radios. The screen above uses a simulated radio link.

[Radio tests](docs/radio/en/README.md) · [Flash a board](docs/radio/en/FLASHING.md) · [Connect in the app](docs/radio/en/USING.md) · [Meshtastic setup](https://quite.space/docs/meshtastic/)

### Meet at the boathouse

Mark the launch, sketch a route and send an **I'm OK** check-in. If Finn's
position stops updating, the map shows how old it is. Recording the path you
actually took is a separate action: start a **Sweep**, stop it when you land,
then export GPX, GeoJSON or CSV.

![Maya and Finn on a shared map of Lake Bled, with a route from the launch to the boathouse.](docs/screens/field-tapes/map.webp)

[Field guide](https://quite.space/docs/field/) · [How positions expire](adr/ADR-031-the-field-is-a-map-of-claims.md) · [Map © OpenStreetMap contributors](https://www.openstreetmap.org/copyright)

### Did we leave the greenhouse door open?

A sensor can join a private space with its own key. Open the instrument
panel to check the door, compare temperatures across two beds or see how
much light reaches the seedlings. These readings come from the simulator.
To use a real sensor, connect an ESP32 over USB or 2.4 GHz Wi-Fi.

![The Glasshouse instrument panel shows door, light, temperature and humidity readings beside a greenhouse at dusk.](docs/screens/field-tapes/instruments.webp)

[Build a sensor](https://quite.space/docs/instruments/) · [ESP32 guide](docs/instruments/ESP32.md) · [Arduino examples](sdk/instrument-arduino/examples/)

### Back home, headphones on

**00:18** · “Here's where the dock starts to sing.” Pin that note to the
recording, upload a second mix and listen to both versions. Each keeps its
own comments. When the track is ready, write up the trip as a post with a
moving sky behind it.

![Stillwater in the studio: two mixes, three notes on the timeline and a cassette deck by the window.](docs/screens/field-tapes/studio.webp)

[Projects and versions](https://quite.space/docs/objects/) · [Posts](https://quite.space/docs/posts/) · [Atmospheres](https://quite.space/docs/atmosphere/)

<details>
<summary><strong>See all six screens without the VHS treatment</strong></summary>

These are captures of the real web client at phone width, with fictional
profiles, locations and spaces. The landscapes and hardware in the wide
frames are illustrations. [About the captures](scripts/screens/README.md)

<p align="center">
  <a href="docs/screens/field-tapes/01-messages.webp"><img src="docs/screens/field-tapes/01-messages.webp" width="31%" alt="Canoe Club chat with a photo, a reaction and a quoted reply"></a>
  <a href="docs/screens/field-tapes/02-radio.webp"><img src="docs/screens/field-tapes/02-radio.webp" width="31%" alt="Radio discovery, an invitation and the link to Maya"></a>
  <a href="docs/screens/field-tapes/03-field.webp"><img src="docs/screens/field-tapes/03-field.webp" width="31%" alt="Field map with two positions, a route and a boathouse marker"></a>
</p>

<p align="center">
  <a href="docs/screens/field-tapes/04-sensors.webp"><img src="docs/screens/field-tapes/04-sensors.webp" width="31%" alt="The Glasshouse space with two simulated instruments"></a>
  <a href="docs/screens/field-tapes/05-studio.webp"><img src="docs/screens/field-tapes/05-studio.webp" width="31%" alt="Two versions of Stillwater and three comments tied to the audio"></a>
  <a href="docs/screens/field-tapes/06-posts.webp"><img src="docs/screens/field-tapes/06-posts.webp" width="31%" alt="The other side of the lake, a post under an aurora"></a>
</p>

</details>

## Download

**Public beta.** The desktop builds are experimental. The macOS app isn't
notarized, and the Linux package is distributed directly.

| Platform | Requirements | Latest build |
| --- | --- | --- |
| macOS | 13.3+, Apple Silicon and Intel | [Universal DMG](https://github.com/drrainlab/quite.space/releases/latest/download/quite-space-macos-universal.dmg) |
| Linux | Debian 12+ or Ubuntu 22.04+, x86-64 | [Debian package](https://github.com/drrainlab/quite.space/releases/latest/download/quite-space-linux-amd64.deb) |
| Android | 7.0+, arm64 | [APK](https://github.com/drrainlab/quite.space/releases/latest/download/quite-space-android.apk) |

Compare your file's SHA-256 digest with the matching line in
[SHA256SUMS](https://github.com/drrainlab/quite.space/releases/latest/download/SHA256SUMS)
from the same release.

<details>
<summary>Install on macOS, Linux or Android</summary>

**macOS.** Open the disk image, drag **Quite Space** to Applications and
try opening it once. If macOS can't verify the developer, check the source
of the download before choosing **System Settings → Privacy & Security →
Open Anyway**.

**Linux.** From the download directory, use `apt` so it installs the GTK
and WebKit dependencies too:

```sh
sudo apt install ./quite-space-linux-amd64.deb
```

**Android.** Open the APK and allow installation from that source when
prompted. There's no Play Store listing. If an update reports a different
signing key, stop and [let us know](SECURITY.md) rather than uninstalling
your existing app.

</details>

## What stays on your devices

Your phone and computer can share one identity. Each runs its own node.
Messages can travel directly over a LAN, through a relay or over a compatible
radio link. Changing the route doesn't create a new conversation.

- **Private spaces** are end-to-end encrypted. A relay temporarily holds
  encrypted messages and can observe their size and timing.
- **Public spaces** carry signed plaintext. Only publish what you're
  comfortable making public.
- **Radio** carries small messages, not media. Shared positions travel one
  hop. Don't plan a trip assuming everyone can reach everyone else through
  a chain of radios.
- **Back up your keys.** There is no account recovery service. Keep your
  backup and the passphrase you need to open it somewhere safe.

[Public access](adr/ADR-016-public-access.md) · [1.x compatibility](adr/ADR-033-what-1-0-promises.md) · [Architecture](https://quite.space/architecture/) · [Relay status](https://quite.space/relays/)

## Run from source

From the repository root with **Go 1.25.6 or later**, run the two-node
protocol demo:

```sh
go run ./cmd/terminal demo
```

To open the client in a browser, choose a passphrase for the local keystore.
This Bash example reads it without putting it in your shell history:

```bash
read -rs -p 'Local passphrase: ' pass
echo
QP_PASSPHRASE="$pass" go run ./cmd/terminal ui --data "$HOME/.quite-demo"
unset pass
```

The browser connects to your own node on `127.0.0.1`. Use `terminal node`
for a headless setup, or run `go run .` inside [cmd/desktop](cmd/desktop/)
for the desktop shell.

To run a relay with a persistent identity:

```sh
go run ./cmd/terminal-relay --listen :7411 --data "$HOME/.quite-relay"
```

[Self-hosting](https://quite.space/docs/self-hosting/) · [Relay status API](docs/RELAY_STATUS_API.md) · [Architecture decisions](adr/README.md) · [User guide in Russian](docs/guide/README.md)

## Licence

Two licences, split by what a piece of code *does*:

- **Apache-2.0** — the protocol, schemas, kernel, transports, the relay's wire
  protocol and client, the SDKs and the clients. Everything we want to see
  everywhere: run it, embed it, ship a closed product on top of it, put this on
  a device. The patent grant is explicit.
- **AGPL-3.0-only** — the components an operator stands up so that *other
  people* can use them: `transports/relayserver`, `cmd/terminal-relay` and
  `cmd/quiet-bridge`. Free to run, to modify and to charge for hosting — but
  offer a modified version to users over a network and those users can have
  that version's source.

The relay's server and client live in separate Go packages precisely so that
line can hold; the reasoning, and the directory-by-directory map, is in
[LICENSING.md](LICENSING.md).

Names, logos and the Official Relay / Verified Space marks are granted by
neither licence — see [TRADEMARK_POLICY.md](TRADEMARK_POLICY.md). Fork freely,
under your own name.

Contributing: [CONTRIBUTING.md](CONTRIBUTING.md) ·
Reporting a vulnerability: [SECURITY.md](SECURITY.md)

---

<div align="center">

*the space between us belongs to us*

</div>
