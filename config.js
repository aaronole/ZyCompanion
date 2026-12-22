'use strict';
/* ===========================================================================
   ZyCom(panion) settings. Nothing here needs editing each cycle any more: the Meta Usage tab finds the current
   event (cycle, Battle Tower or Worlds) on its own from Zygarden's tournament list.
   =========================================================================== */

// Zygarden's API only lets zygarden.gg itself read it from a browser, so requests go through the same relay
// StreamAssist uses. It needs to allow /api/v2/trainers, /api/v2/trainer/..., /api/v2/community/... and
// /api/v2/communities/... Set to '' to talk to Zygarden directly (only works from zygarden.gg).
const RELAY = 'https://streamassist-relay.aaronole.workers.dev';
const API_ORIGIN = 'https://api.zygarden.gg';

// Battle Frontier's community id on Zygarden
const BF_COMMUNITY = '019ce85c-32a5-49cf-b534-7e2e1b44d62f';

/* Meta Usage finds the current event like this: the most recent tournament in the community's list (skipping empty ones)
   that is a cycle, Battle Tower or Worlds names the event, then every tournament in the list with the same cycle /
   Battle Tower / Worlds name is included, whatever its tier or region. */
const EVENT_OVERRIDE = '';        // e.g. 'S3C1' or 'S3WC' to look at a specific event instead of the newest. '' = newest
const INCLUDE_TOP_CUTS = false;   // Top Cut brackets are single-elimination follow-ups; leave them out of usage numbers
const LIST_PAGES = 5;             // how many pages (50 tournaments each) of the list to look through at most

const TIERS = ['Mythical', 'Legendary', 'Champion', 'Elite', 'Expert', 'Premier', 'Ace', 'Open'];
const REGIONS = ['NA', 'EMEA', 'LATAM', 'APAC'];
