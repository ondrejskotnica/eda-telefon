# Eda — Hlasový & Video AI Telefon

Otevřená webová aplikace, přes kterou si můžeš zdarma zavolat s hlasovým AI asistentem **Edou** v češtině (přímo z prohlížeče nebo jako PWA aplikace na mobilu). Běží čistě na frontendu přes **Gemini Live API** (`BidiGenerateContent`) — bez backendu, bez databáze a bez ukládání klíčů na server.

## Funkce
- **Živý hlasový hovor v češtině** — obousměrný 16 kHz / 24 kHz audio stream s okamžitým skákáním do řeči (barge-in) a vyzváněcím tónem.
- **Videohovor (kamera)** — během hovoru zapneš přední nebo zadní kameru a Eda vidí, co mu ukazuješ.
- **Přístup na internet (Google Search)** — Eda dokáže vyhledat aktuální počasí, zprávy nebo fakta přímo během hovoru.
- **Dlouhodobá paměť** — řekni mu *„Edo, pamatuj si, že...“* a uloží si to do paměti v prohlížeči (`localStorage`) pro příští hovory.
- **Živý přepis hovoru a psaní** — titulky v reálném čase a výsuvný panel s historií hovoru + možností psát zprávy za běhu.
- **Rychlé režimy** — *Parťák*, *Poradce*, *Angličtina*, *Vtipálek* + výběr hlasu a vlastních instrukcí.
- **Připraveno na mobil (PWA)** — přidej si stránku na plochu iPhonu/Androidu jako normální aplikaci.

## Soukromí a API klíč (BYOK)
Každý uživatel si zadává vlastní bezplatný klíč z [Google AI Studio](https://aistudio.google.com/apikey) v nastavení aplikace. Klíč zůstává uložený **výhradně v jeho prohlížeči (`localStorage`)** a v tomto repozitáři nejsou žádné soukromé údaje.

## Vlastní nasazení (Cloudflare Workers / Pages)
1. Udělej si **Fork** tohoto repozitáře.
2. V [Cloudflare Dashboard](https://dash.cloudflare.com/) zvol **Workers & Pages** → **Create application** → **From Git repository** a vyber svůj fork.
3. Soubor `wrangler.jsonc` je už připravený — stačí dát **Deploy** a máš vlastní HTTPS adresu zdarma.
