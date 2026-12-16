# Nasadenie DuoSpend na domáci server (npm alebo Docker + Tailscale)

Apka beží cez `npm start` alebo v Dockeri a je dostupná dvoma cestami:

- **z domácej Wi-Fi:** `http://<IP servera>:3080` (napr. `http://192.168.1.50:3080`) – na bežné používanie,
- **cez Tailscale Serve:** `https://<server>.<tailnet>.ts.net` – HTTPS adresa len pre zariadenia
  v tvojom tailnete. Potrebuje ju Enable Banking ako redirect URL (vyžaduje HTTPS). Presmerovanie
  robí tvoj prehliadač, servery Enable Banking ju nevolajú, takže nemusí byť verejná.

Všetky dáta (účty, transakcie, partneri, príjmy, sporenie) sú uložené na serveri, takže každé
zariadenie vidí to isté. Prepínač AI funkcií je naďalej nastavenie každého zariadenia zvlášť.

> Apka nemá prihlasovanie. Port 3080 nikdy nepresmerovávaj na routeri do internetu
> a nepoužívaj `tailscale funnel` – oboje by apku zverejnilo.


## Nasadenie bez Dockeru (npm)

Na serveri stačí Node.js 22+.

```bash
git pull                     # alebo prvé stiahnutie: git clone <repo> duospend && cd duospend
npm ci
npm run build                # zostaví frontend do dist/
npm start                    # beží produkčne (servíruje dist/), dáta ukladá do ./.data
```

`npm start` beží vždy v produkčnom režime. Ak chýba `dist/`, server sa nespustí a vypíše,
že treba najprv `npm run build`. Po každom `git pull` spusti znova `npm ci`, `npm run build`
a reštartuj server.

V `.env` na serveri nastav:

```
ENABLE_BANKING_APP_ID="<id produkčnej aplikácie>"
ENABLE_BANKING_PRIVATE_KEY_PATH="./keys/enablebanking.pem"   # kľúč PRODUKČNEJ aplikácie
APP_URL="https://domaci-server.tail1234.ts.net"
HOST="0.0.0.0"               # len v domácej sieti / Tailscale, nikdy nie do internetu
PORT="3080"
```

Dáta sú v priečinku `.data/` vedľa apky (`app-state.json`, `banking.json`), iné miesto nastavíš
cez `DATA_DIR`.

### Automatické aktualizácie po pushnutí na GitHub (LXC / bez Dockeru)

Server si každých 5 minút sám skontroluje GitHub. GitHub na server nevidí a nič naň neposiela,
takže netreba otvárať porty ani ukladať na GitHub žiadne kľúče.

Jednorazová inštalácia (ako root, v priečinku apky):

```bash
# odporúčané: apka beží pod samostatným používateľom, nie ako root
useradd -r -m -s /usr/sbin/nologin duospend
chown -R duospend: /cesta/k/duospend
# ak apku teraz spúšťaš ručne (npm start), najprv ju zastav – port by bol obsadený
bash deploy/install-autoupdate.sh --user duospend
```

Skript vytvorí systemd službu `duospend` (apka sa spustí aj po reštarte LXC) a časovač
`duospend-update.timer`. Pri súkromnom repe musí mať používateľ `duospend` deploy kľúč
(GitHub → repo → Settings → Deploy keys, **bez** práva zápisu) v `~duospend/.ssh` a `origin`
musí byť SSH adresa (`git@github.com:...`).

Čo sa stane po pushnutí na `main`:

1. `git fetch` nájde novú verziu → `git merge --ff-only`, `npm ci`, kontrola typov (`tsc`).
2. Frontend sa zostaví do `dist.new` a až po úspechu nahradí `dist`.
3. Reštart služby a kontrola `/api/health`.
4. Ak čokoľvek zlyhá, automaticky sa vráti predchádzajúca verzia.

Necommitnuté zmeny v priečinku apky aktualizácia nikdy neprepíše – vtedy ju preskočí a zapíše to do logu.
`.env`, `keys/` a `.data/` git ignoruje, aktualizácia ich nemení.

```bash
journalctl -u duospend-update        # čo robili aktualizácie
systemctl start duospend-update      # aktualizovať hneď, bez čakania
systemctl list-timers duospend-update
systemctl disable --now duospend-update.timer   # vypnúť automatické aktualizácie
```

### Prázdny štart, keď na serveri zostali staré (ukážkové) dáta

Apka si dáta z prehliadača nikam nenahráva: čo je v `.data/`, to vidíte. Server zastav,
priečinok presuň do zálohy (nemaž ho) a server spusti znova:

```bash
mv .data .data.backup-$(date +%Y%m%d)
npm start
```

Ak si chceš zálohu neskôr zmazať, pamätaj, že obsahuje finančné dáta a bankové relácie.

## 1. Tailscale na serveri

1. Nainštaluj Tailscale na server a prihlás ho do tailnetu: `sudo tailscale up`.
2. V admin konzole Tailscale (DNS) zapni **MagicDNS** a **HTTPS Certificates**.
3. Zisti adresu servera: `tailscale status --self` (alebo v admin konzole v časti Machines),
   napr. `domaci-server.tail1234.ts.net`.

Poznámka: pri vydaní HTTPS certifikátu sa názov stroja a tailnetu zapíše do verejných
Certificate Transparency logov. Server tým dostupný nebude, ale názov radšej zvoľ neutrálny.

## 2. Súbory na serveri

```bash
git clone <repo> duospend && cd duospend
mkdir -p keys
# skopíruj sem privátny kľúč PRODUKČNEJ aplikácie Enable Banking (napr. cez scp)
chmod 644 keys/enablebanking.pem   # kontajner beží ako používateľ node (uid 1000)
cp .env.example .env
```

V `.env` na serveri nastav:

```
ENABLE_BANKING_APP_ID="<id produkčnej aplikácie>"
APP_URL="https://domaci-server.tail1234.ts.net"
GEMINI_API_KEY="..."        # len ak budeš používať AI funkcie
```

Cestu ku kľúču, HOST, PORT a DATA_DIR nastavuje `docker-compose.yml`, v `.env` ich netreba.
Apka beží na porte **3080** servera (port 3000 je obsadený). Iný port nastavíš v `.env`: `DUOSPEND_PORT=3090`
– potom ho použi aj v príkaze `tailscale serve` a v adrese apky.
Súbory `.env` a `keys/` sú v `.gitignore` aj `.dockerignore`, do obrazu sa nedostanú.

## 3. Enable Banking – produkčná aplikácia

V Enable Banking Control Paneli vytvor produkčnú aplikáciu a ako redirect URL zadaj:

```
https://domaci-server.tail1234.ts.net/api/banking/callback
```

Musí sa presne zhodovať s `APP_URL` + `/api/banking/callback`.

## 3b. Trading 212 (voliteľné)

Enable Banking Trading 212 nepodporuje, apka ho preto číta cez oficiálne Trading 212 Public API.

1. V aplikácii Trading 212 vytvor API kľúč **iba s právami na čítanie**: `account`,
   `history:transactions`, `history:dividends`. Obchodovanie (orders) nechaj vypnuté.
2. Do zoznamu povolených IP zadaj verejnú IPv4 servera (`curl -4 https://ifconfig.me` na serveri),
   len samotnú adresu, prípadne s `/32`.
3. Do `.env` na serveri pridaj:

   ```
   TRADING212_API_KEY="..."
   TRADING212_API_SECRET="..."
   # druhý partner: TRADING212_2_API_KEY / TRADING212_2_API_SECRET
   ```

4. Reštartuj apku (`docker compose up -d`, pri npm reštartuj proces) a v apke otvor
   **Pripojiť banku → Trading 212 → Pripojiť**.

Načíta sa celková hodnota účtu, dividendy, úroky a poplatky za posledný rok. Vklady, výbery a nákupy
akcií sa neimportujú, aby sa výdavky nezdvojili s bankou. Ak sa domáca IP zmení, synchronizácia
skončí chybou 401 – vtedy aktualizuj IP v nastaveniach kľúča.

## 4. Spustenie

```bash
docker compose up -d --build
docker compose logs -f          # čakaj na „DuoSpend Server beží…“
sudo tailscale serve --bg 3080  # HTTPS v tailnete → 127.0.0.1:3080
tailscale serve status
```

Over: `curl http://127.0.0.1:3080/api/banking/status` by mal vrátiť `"configured":true`
a redirect URL s tvojou ts.net adresou.

Potom otvor `http://<IP servera>:3080` na mobile alebo notebooku v domácej Wi-Fi.
Serveru odporúčam na routeri nastaviť pevnú IP (DHCP rezerváciu).

**Pripájanie banky** rob zo zariadenia, ktoré má zapnutý Tailscale: po súhlase v banke ťa
Enable Banking vráti na ts.net adresu. Dáta sa potom uložia na server a uvidíte ich všade.

Ak server otváraš cez vlastný názov (nie IP, localhost ani `.local`/`.lan`), pridaj ho do
`ALLOWED_HOSTS` v `.env`. Ostatné názvy server odmietne (ochrana proti DNS rebindingu).

## Prvé spustenie – prázdny štart

Nový server začína **bez dát** (žiadne ukážkové transakcie). Pri prvom otvorení sa ukážu
nastavenia páru: zadaj mená a mesačné príjmy, potom cez „+ Pridať“ → Pripojiť banku pripoj
účty. Z banky sa načítajú zostatky a pohyby za posledných 90 dní, ďalšie synchronizácie
dopĺňajú len nové pohyby.

Z banky sa nenačítajú: sporenie, ručné transakcie, záruky, mesačné príjmy ani tvoje úpravy
kategórií – tie zadáš v apke.

## Server už beží so starými (ukážkovými) dátami

Apka si dáta z prehliadača ani z PC nikam nenahráva: čo je v Docker volume `duospend-data`,
to vidíte. Ak tam zostali ukážkové alebo sandbox dáta, zálohuj volume a potom ho zmaž.

> **Pozor:** `docker volume rm` natrvalo zmaže všetky dáta apky aj bankové relácie.
> Najprv urob zálohu (príkaz nižšie v časti Bezpečnosť).

```bash
docker run --rm -v duospend-data:/d -v "$PWD":/b alpine tar czf /b/duospend-pred-vycistenim.tgz -C /d .
docker compose down
docker volume rm duospend-data
docker compose up -d --build
```

## Aktualizácia

```bash
git pull && docker compose up -d --build
```

Bankové relácie sú v Docker volume `duospend-data` a aktualizáciu prežijú.

## Bezpečnosť – čo treba vedieť

- **Kto má prístup:** každé zariadenie v tvojom tailnete. Ak v ňom máš aj cudzie zariadenia
  alebo zdieľaš stroje, obmedz prístup k serveru cez Tailscale ACL.
- **Domáca Wi-Fi:** apku a všetky finančné dáta vidí každé zariadenie v sieti – aj návštevy
  a smart zariadenia. Hostí púšťaj na samostatnú hosťovskú sieť.
- **HTTP v LAN:** prevádzka po Wi-Fi nie je šifrovaná cez HTTPS (chráni ju len heslo Wi-Fi).
  Kto chce šifrovanie aj doma, môže vždy používať ts.net adresu.
- **Súbežné úpravy:** ak dvaja upravia to isté naraz, nič sa potichu neprepíše – apka načíta
  novšiu verziu a požiada o zopakovanie poslednej úpravy.
- **Dáta na serveri:** `/data/app-state.json` (+ predchádzajúca verzia `.bak`) a bankové
  relácie `/data/banking.json`, nešifrované na disku servera.
- **Záloha:** `docker run --rm -v duospend-data:/d -v "$PWD":/b alpine tar czf /b/duospend-data.tgz -C /d .`
  Záloha obsahuje všetky finančné dáta a bankové relácie – ulož ju bezpečne.
