// ---------- Simple original SVG icons (48x48 viewBox, white silhouettes) ----------
const ICONS = {
  pickaxe:
    '<svg viewBox="0 0 48 48"><path d="M7 17C15 7 31 5 43 11l-2 4C31 11 20 12 12 19z"/><rect x="22" y="10" width="5" height="34" rx="2.5" transform="rotate(-18 24.5 27)"/></svg>',
  rifle:
    '<svg viewBox="0 0 48 48"><path d="M3 19h27l4-3h11v6h-6v4H28l-3 9h-7l2-9h-5l-2 5H8l1-5H3z"/></svg>',
  shotgun:
    '<svg viewBox="0 0 48 48"><path d="M2 20h34v-2h9v6H30v3h-9l-4 8h-7l3-8H2z"/><rect x="22" y="25" width="9" height="3" rx="1"/></svg>',
  medkit:
    '<svg viewBox="0 0 48 48"><rect x="18" y="7" width="12" height="7" rx="2"/><rect x="7" y="12" width="34" height="27" rx="4"/><path fill="#c0392b" d="M21 16h6v6h6v6h-6v6h-6v-6h-6v-6h6z"/></svg>',
  shieldPotion:
    '<svg viewBox="0 0 48 48"><path d="M19 5h10v4h-2v7l9 14a6 6 0 0 1-5 9H17a6 6 0 0 1-5-9l9-14V9h-2z"/><path fill="#3d8bff" d="M15 30h18l1.5 2.5A3 3 0 0 1 32 36H16a3 3 0 0 1-2.5-3.5z"/></svg>',
};

// Generic loot-tier colors used for the slot stripe.
export const RARITY_COLORS = {
  common: '#9aa0a6',
  uncommon: '#4caf50',
  rare: '#3d8bff',
  epic: '#a259ff',
  legendary: '#f5a623',
};

/**
 * Item definitions. `kind` decides how Left-Click behaves:
 * - melee: short-range swing (harvesting tool)
 * - gun: hitscan with magazine, reserve ammo and reload
 * - consumable: channel for useTime seconds, then apply effect
 * `held` picks which placeholder mesh the player holds.
 */
export const ITEM_DEFS = {
  pickaxe: {
    name: 'Harvesting Tool',
    kind: 'melee',
    held: 'pickaxe',
    rarity: 'common',
    icon: ICONS.pickaxe,
    fireInterval: 0.45,
    damage: 50, // per swing against build pieces
    range: 2.6, // meters from the player's chest
  },
  rifle: {
    name: 'Assault Rifle',
    kind: 'gun',
    held: 'rifle',
    rarity: 'rare',
    icon: ICONS.rifle,
    fireInterval: 0.11, // full auto while held
    damage: 30,
    pellets: 1,
    magSize: 30,
    ammoType: 'medium',
    reloadTime: 2.0,
    range: 400,
    hipSpread: 1.0, // degrees, base cone at hip
    adsSpread: 0.25, // degrees, base cone when aimed
    bloomSpread: 3.5, // extra degrees at full bloom
    bloomPerShot: 0.22,
    crosshairBase: 6, // px gap of the crosshair at rest
  },
  shotgun: {
    name: 'Pump Shotgun',
    kind: 'gun',
    held: 'shotgun',
    rarity: 'uncommon',
    icon: ICONS.shotgun,
    fireInterval: 0.9,
    damage: 12, // per pellet
    pellets: 9,
    magSize: 5,
    ammoType: 'shells',
    reloadTime: 2.4,
    range: 60,
    hipSpread: 5.5,
    adsSpread: 4.0,
    bloomSpread: 0,
    bloomPerShot: 0,
    crosshairBase: 22,
  },
  medkit: {
    name: 'Med Kit',
    kind: 'consumable',
    held: 'consumable',
    rarity: 'uncommon',
    icon: ICONS.medkit,
    useTime: 4.0,
    effect: 'health',
    amount: 100,
    cap: 100,
    maxStack: 3,
  },
  shieldPotion: {
    name: 'Shield Potion',
    kind: 'consumable',
    held: 'consumable',
    rarity: 'rare',
