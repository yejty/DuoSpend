import type React from 'react';
import { Category, OwnerId, SavingsCategory } from '../types';

export const CATEGORY_COLORS: Record<Category, string> = {
  'Potraviny a domácnosť': '#10b981', // Emerald green
  'Bývanie a nájom': '#3b82f6', // Blue
  'Energie a účty': '#f59e0b', // Amber
  'Reštaurácie a kaviarne': '#f97316', // Orange
  'Doprava a pohonné hmoty': '#06b6d4', // Cyan
  'Nákupy a osobná radosť': '#ec4899', // Pink / Rose
  'Zdravie a šport': '#14b8a6', // Teal
  'Zdravie a lekáreň': '#2dd4bf', // Teal light
  'Zábava a predplatné': '#8b5cf6', // Violet
  'Cestovanie a dovolenka': '#6366f1', // Indigo
  'Deti a domáci miláčikovia': '#eab308', // Yellow
  'Príjem a mzda': '#22c55e', // Green
  'Iné': '#64748b', // Slate
};

export const SAVINGS_CATEGORY_COLORS: Record<SavingsCategory, { hex: string; bgClass: string; textClass: string; borderClass: string }> = {
  'Rezerva': {
    hex: '#0d9488', // Teal
    bgClass: 'bg-teal-500/10',
    textClass: 'text-teal-400',
    borderClass: 'border-teal-500/30',
  },
  'Investície': {
    hex: '#10b981', // Emerald
    bgClass: 'bg-emerald-500/10',
    textClass: 'text-emerald-400',
    borderClass: 'border-emerald-500/30',
  },
  'Dôchodok': {
    hex: '#f43f5e', // Rose
    bgClass: 'bg-rose-500/10',
    textClass: 'text-rose-400',
    borderClass: 'border-rose-500/30',
  },
  'Ciele': {
    hex: '#84cc16', // Lime
    bgClass: 'bg-lime-500/10',
    textClass: 'text-lime-400',
    borderClass: 'border-lime-500/30',
  },
  'Poistenie': {
    hex: '#38bdf8', // Sky
    bgClass: 'bg-sky-500/10',
    textClass: 'text-sky-400',
    borderClass: 'border-sky-500/30',
  },
  'Iné': {
    hex: '#a1a1aa', // Zinc
    bgClass: 'bg-zinc-500/10',
    textClass: 'text-zinc-400',
    borderClass: 'border-zinc-500/30',
  },
};

export const OWNER_COLORS = {
  joint: {
    name: 'Spoločný účet',
    shortLabel: 'Spoločný',
    hex: '#0284c7', // Sky Blue
    bgClass: 'bg-sky-500/10 text-sky-400 border-sky-500/30',
    badgeClass: 'bg-sky-950/80 text-sky-300 border-sky-700/60',
    accentText: 'text-sky-400',
    accentBorder: 'border-sky-500/50',
    avatarBg: 'bg-sky-500/20 text-sky-300 border-sky-500/40',
  },
  partner1: {
    name: 'Partner A',
    shortLabel: 'Partner A',
    hex: '#8b5cf6', // Violet
    bgClass: 'bg-p1-500/10 text-p1-400 border-p1-500/30',
    badgeClass: 'bg-p1-950/80 text-p1-300 border-p1-700/60',
    accentText: 'text-p1-400',
    accentBorder: 'border-p1-500/50',
    avatarBg: 'bg-p1-500/20 text-p1-300 border-p1-500/40',
  },
  partner2: {
    name: 'Partner B',
    shortLabel: 'Partner B',
    hex: '#f59e0b', // Amber
    bgClass: 'bg-p2-500/10 text-p2-400 border-p2-500/30',
    badgeClass: 'bg-p2-950/80 text-p2-300 border-p2-700/60',
    accentText: 'text-p2-400',
    accentBorder: 'border-p2-500/50',
    avatarBg: 'bg-p2-500/20 text-p2-300 border-p2-500/40',
  },
};

export function getCategoryColor(category: Category | string): string {
  return CATEGORY_COLORS[category as Category] || '#94a3b8';
}

export function getOwnerConfig(ownerId: OwnerId) {
  if (ownerId === 'partner2') return OWNER_COLORS.partner2;
  if (ownerId === 'partner1') return OWNER_COLORS.partner1;
  return OWNER_COLORS.joint;
}

/** Predvoľby farieb, z ktorých si partneri vyberajú v Nastaveniach (spoločný účet má modrú). */
export const PARTNER_COLOR_PRESETS = [
  '#8b5cf6', // fialová
  '#f59e0b', // jantárová
  '#ec4899', // ružová
  '#10b981', // smaragdová
  '#ef4444', // červená
  '#f97316', // oranžová
  '#84cc16', // limetková
  '#14b8a6', // tyrkysová
  '#6366f1', // indigová
  '#a855f7', // purpurová
];

export const DEFAULT_PARTNER_COLORS = { partner1: '#8b5cf6', partner2: '#f59e0b' } as const;

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

/** Bezpečná farba partnera: platný #rrggbb, inak predvolená. */
export function partnerColor(id: 'partner1' | 'partner2', color?: string): string {
  return color && HEX_RE.test(color) ? color : DEFAULT_PARTNER_COLORS[id];
}

/**
 * Prenesie zvolené farby partnerov do celej aplikácie: hex pre grafy a inline štýly
 * a CSS premenné --p1 / --p2, z ktorých berú farbu triedy p1-* a p2-*.
 */
export function applyPartnerColors(partners: { id: OwnerId; avatarColor?: string }[]) {
  for (const id of ['partner1', 'partner2'] as const) {
    const hex = partnerColor(id, partners.find((p) => p.id === id)?.avatarColor);
    OWNER_COLORS[id].hex = hex;
    if (typeof document !== 'undefined') {
      document.documentElement.style.setProperty(id === 'partner1' ? '--p1' : '--p2', hex);
    }
  }
}

/** Farebný štítok vlastníka (pozadie, rámik a text z jeho farby). */
export function ownerBadgeStyle(ownerId: OwnerId): React.CSSProperties {
  const hex = getOwnerConfig(ownerId).hex;
  return { backgroundColor: `${hex}1f`, borderColor: `${hex}59`, color: hex };
}
