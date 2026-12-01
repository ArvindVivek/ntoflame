// Geometry shared by scenes 2 and 3 so the flame graph does not move across the cut.
import { flames } from '../data';
import type { FlameView } from '../kit/FlameGraph';
import { band, contentW, space } from '../kit/theme';

const rowH = 41;
const rows = flames.sqliteWall.depth + 1;
export const FLAME = { x: space.margin, width: contentW, rowH, height: rows * rowH, top: band.contentBottom - rows * rowH };
export const fullView = (at: number, ease?: number): FlameView => ({ at, x0: 0, x1: flames.sqliteWall.total, d0: 0, rowH, ease });
export const TERM_TITLE = 'host terminal, driving the QNX 8.0 guest over ssh';
