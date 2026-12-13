# Nasadenie DuoSpend na domáci server (Docker + Tailscale)

Apka beží v Dockeri a je dostupná dvoma cestami:

- **z domácej Wi-Fi:** `http://<IP servera>:3080` (napr. `http://192.168.1.50:3080`) – na bežné používanie,
- **cez Tailscale Serve:** `https://<server>.<tailnet>.ts.net` – HTTPS adresa len pre zariadenia
  v tvojom tailnete. Potrebuje ju Enable Banking ako redirect URL (vyžaduje HTTPS). Presmerovanie
  robí tvoj prehliadač, servery Enable Banking ju nevolajú, takže nemusí byť verejná.

Všetky dáta (účty, transakcie, partneri, príjmy, sporenie) sú uložené na serveri, takže každé
zariadenie vidí to isté. Prepínač AI funkcií je naďalej nastavenie každého zariadenia zvlášť.

> Apka nemá prihlasovanie. Port 3080 nikdy nepresmerovávaj na routeri do internetu
> a nepoužívaj `tailscale funnel` – oboje by apku zverejnilo.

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

## Presun existujúcich dát z PC na server (voliteľné)

Ak chceš namiesto prázdneho štartu preniesť dáta z lokálneho behu na PC
(`.data/app-state.json`), urob to pred prvým otvorením apky na serveri. Pozor: sandbox
účty (Mock ASPSP) sa na serveri synchronizovať nedajú a ručne zadané transakcie sa môžu
zdvojiť s pohybmi z banky.

```bash
docker compose cp app-state.json duospend:/data/app-state.json
docker compose restart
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
