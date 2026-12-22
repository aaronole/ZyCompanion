'use strict';
/* ===========================================================================
   ZyCom(panion) settings: the only file you need to edit each cycle.
   =========================================================================== */

// Zygarden's API only lets zygarden.gg itself read it from a browser, so requests go through the same relay
// StreamAssist uses. If the relay restricts which paths it forwards, it needs to allow /api/v2/trainers,
// /api/v2/trainer/... and /api/v2/community/... Set to '' to talk to Zygarden directly (only works from zygarden.gg).
const RELAY = 'https://streamassist-relay.aaronole.workers.dev';
const API_ORIGIN = 'https://api.zygarden.gg';

// Battle Frontier's community id on Zygarden
const BF_COMMUNITY = '019ce85c-32a5-49cf-b534-7e2e1b44d62f';

// Fallback for the cycle shown on the Meta Usage tab. Normally it's read from the tournament names (e.g. "...NA Mythical S3C1").
const CYCLE_LABEL = 'S3C1';

/* Tournaments to pull usage from, as [label, tournament id]. Only the id matters: the site loads each tournament's own
   name from Zygarden ("Battle Frontier: NA Mythical S3C1") and reads the region (NA, EMEA, LATAM, APAC), tier (Mythical,
   Legendary, Champion, Elite, Expert, Premier, Ace, Open) and cycle from it, so nothing needs tagging. The label is just
   a reminder for you, and a fallback if a tournament's name can't be loaded. */
const TOURNAMENTS = [
  ['NA Mythical',     '01a0c414-6877-4556-85b9-9868c7c40a9a'],
  ['EMEA Mythical',   '01a0c435-3ed0-4c3d-b124-589af7944e7a'],
  ['LATAM Mythical',  '01a0c441-df1f-4c0c-9dd2-d928f9b1096e'],
  ['APAC Mythical',   '01a0c447-c99f-42ca-9215-7fa3bea919ed'],
  ['NA Legendary',    '01a0c417-d9f7-4a4d-902b-fed6fb911215'],
  ['EMEA Legendary',  '01a0c436-8f55-4705-a6e2-c742fd6458ce'],
  ['LATAM Legendary', '01a0c443-539b-446b-abc1-f99772b53d3a'],
  ['APAC Legendary',  '01a0c448-fbde-4959-bede-3345c252f235'],
  ['NA Champion',     '01a0c41b-d13c-49a6-9a1e-799512bc93a8'],
  ['EMEA Champion',   '01a0c438-3345-4bd8-81e6-d47627f1ebad'],
  ['LATAM Champion',  '01a0c445-1bac-4da6-82a3-1dbbfacc21e6'],
  ['APAC Champion',   '01a0c44a-bf35-41f6-8963-81ecca4f62b8'],
  ['NA Elite',        '01a0c423-adec-40ad-abeb-b67704e84878'],
  ['EMEA Elite',      '01a0c439-ecf9-4d3d-b235-72b3c7c8d2a1'],
  ['NA Expert',       '01a0c425-6928-4a35-a329-decb821cdb27'],
  ['EMEA Expert',     '01a0c43b-3173-4bd1-a426-3615aa78c6a1'],
  ['NA Ace 1',        '01a0c42c-1cce-4c04-8a19-38769763f288'],
  ['NA Ace 2',        '01a0c42d-58ad-4dbe-a63d-e2109b5766ea'],
  ['NA Open 1',       '01a0c42f-1822-4ddc-9483-214b0ef81e72'],
  ['NA Open 2',       '01a0c431-624d-431e-9587-183c1dbfef08'],
  ['EMEA Open 1',     '01a0c43d-90d0-404a-85e6-da416e0d517d'],
  ['EMEA Open 2',     '01a0c43f-3e70-4d15-805c-a40cd68bdc38'],
];

/* The five metas, in tab order. Every match-up in a bracket carries its meta's name; `match` is a regular expression tested
   against it (names as of S3C1: "Pokémon Go Championship Series", "Cauldron Cup (Battle Frontier)", "Master League S3 C1
   (Battle Frontier)", "Pokémon Go Championship Series - LAIC 2027", "Spectral Cup (Battle Frontier)"). Rename the cups here
   when the new metas are announced. A meta name that matches none of them is listed under "Unassigned metas" on the page
   instead of being guessed at. */
const METAS = [
  { key: 'gl',   label: 'Great League',  match: /^Pok.mon Go Championship Series\s*$/i },  // exact: the LAIC name starts the same way
  { key: 'ul',   label: 'Ultra League',  match: /Cauldron/i },                             // the 2500 CP cup
  { key: 'ml',   label: 'Master League', match: /Master League/i },
  { key: 'cup1', label: 'LAIC',          match: /LAIC/i },
  { key: 'cup2', label: 'Spectral',      match: /Spectral/i },
];
// These are checked first, so a name that matches one of them is never claimed by a league above.
const LIMITED_FIRST = ['cup1', 'cup2'];

const TIERS = ['Mythical', 'Legendary', 'Champion', 'Elite', 'Expert', 'Premier', 'Ace', 'Open'];
const REGIONS = ['NA', 'EMEA', 'LATAM', 'APAC'];
const TOP_TIERS = ['Mythical', 'Legendary']; // the "Top tiers" shortcut

// Fewest games a Pokémon needs to appear in the table (adjustable on the page)
const DEFAULT_MIN_GAMES = 10;
