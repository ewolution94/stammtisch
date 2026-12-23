// The rooms over HTTP, on Folio's shared room API (vendor/ewo/server/room-api.mjs): the routes, body
// limits, errors and the event stream are there; here is what's Stammtisch's.
//
// A new room (POST /api/rooms) may name its game: {name, avatar, game?}.
//
// The actions a page posts to /api/rooms/:code/<action>, with its token in `x-stammtisch-token`: settings,
// sit, move, shuffle, start, next, stop, rematch, bot, avatar, kick, leave. In a game, `move` carries the
// deal's own move: {move: {type: 'play', card: 'h-10'} …}.
//
// The stream's one event: `view` (the room as this page may see it, on every change).

import { GameError, CLOCKS, DEFAULT_SETTINGS, LIMITS, MOVE_SECONDS, ROUNDS } from './rooms.mjs';
import { GAMES, GAME_IDS, tableRange } from './games/index.mjs';
import { createRoomApi } from '../vendor/ewo/server/room-api.mjs';

/**
 * @param {{ games: ReturnType<typeof import('./rooms.mjs').createRooms> }} options
 */
export function createApi({ games }) {
  return createRoomApi({
    games,
    token: 'x-stammtisch-token',
    errors: [GameError],
    config: () => ({
      clocks: CLOCKS,
      moveSeconds: MOVE_SECONDS,
      rounds: ROUNDS,
      seats: LIMITS.seats,
      defaults: DEFAULT_SETTINGS,
      games: Object.fromEntries(GAME_IDS.map((id) => [id, { table: tableRange(id), players: GAMES[id].module.PLAYERS, rules: GAMES[id].module.RULES }])),
    }),
  });
}
