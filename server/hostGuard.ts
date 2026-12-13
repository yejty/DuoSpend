/**
 * Ochrana proti DNS rebindingu.
 *
 * Server nemá prihlasovanie a je dostupný v domácej sieti. Škodlivá webstránka otvorená
 * v prehliadači v tej istej sieti by mohla cez DNS rebinding presmerovať svoju doménu na IP
 * servera a čítať /api/data. Prehliadač vtedy posiela hlavičku Host s doménou útočníka,
 * preto povoľujeme len názvy, ktoré útočník ovládať nemôže:
 *  - IP adresy (192.168.x.x, 10.x, 127.0.0.1, [::1] …)
 *  - localhost, jednoslovné názvy (napr. "server") a lokálne domény .local, .lan, .home.arpa, .internal
 *  - host z APP_URL a z ALLOWED_HOSTS (čiarkou oddelený zoznam), napr. tailnet adresa *.ts.net
 */
import type { NextFunction, Request, Response } from 'express';

function hostnameOf(hostHeader: string): string {
  const h = hostHeader.trim().toLowerCase();
  if (h.startsWith('[')) return h.slice(0, h.indexOf(']') + 1); // [::1]:3000
  return h.replace(/:\d+$/, '');
}

function configuredHosts(): Set<string> {
  const set = new Set<string>();
  const appUrl = process.env.APP_URL;
  if (appUrl && !appUrl.startsWith('MY_')) {
    try {
      set.add(new URL(appUrl).hostname.toLowerCase());
    } catch {
      /* ignore */
    }
  }
  for (const h of (process.env.ALLOWED_HOSTS || '').split(',')) {
    if (h.trim()) set.add(hostnameOf(h));
  }
  return set;
}

export function isAllowedHost(hostHeader: string | undefined, extra = configuredHosts()): boolean {
  if (!hostHeader) return false;
  const host = hostnameOf(hostHeader);
  if (!host) return false;
  if (extra.has(host)) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return true; // IPv4
  if (host.startsWith('[') && host.endsWith(']')) return true; // IPv6
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (!host.includes('.')) return true; // jednoslovný názov v LAN
  return /\.(local|lan|home\.arpa|internal)$/.test(host);
}

export function hostGuard() {
  const extra = configuredHosts();
  return (req: Request, res: Response, next: NextFunction) => {
    if (isAllowedHost(req.headers.host, extra)) return next();
    res
      .status(403)
      .type('text/plain')
      .send(`Nepovolená adresa servera: ${req.hostname}. Pridajte ju do ALLOWED_HOSTS v .env.`);
  };
}
