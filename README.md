# AI Telefon (Gemini Live API + Cloudflare Pages)

Jednoduchý webový telefon, přes který si můžeš zdarma živě zavolat s hlasovým AI asistentem v češtině.

## Jak nasadit na Cloudflare Pages (`*.pages.dev`)

1. Otevři [Cloudflare Dashboard](https://dash.cloudflare.com/) → **Workers & Pages** → **Create** → **Pages** → **Direct Upload**.
2. Pojmenuj projekt (např. `muj-ai-telefon`) a přetáhni sem složku `ai-telefon` (nebo soubor `ai-telefon.zip`).
3. Klikni na **Deploy site** — za pár sekund máš hotovou HTTPS adresu `https://muj-ai-telefon.pages.dev`.

> **Poznámka:** Mikrofon v prohlížeči vyžaduje HTTPS, což `pages.dev` zajišťuje automaticky.

## Jak získat bezplatný API klíč

1. Otevři [Google AI Studio – API Keys](https://aistudio.google.com/apikey) a přihlas se Google účtem.
2. Klikni na **Create API key** a klíč zkopíruj.
3. Na svém webu klepni vpravo nahoře na ozubené kolečko (**Nastavení**), vlož klíč a ulož. Klíč se uloží pouze do tvého prohlížeče (`localStorage`).
4. Klepni na zelené tlačítko **Zavolat**, povol mikrofon a mluv česky!
