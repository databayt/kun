// media-seats — the registry. A seat is an adapter { id, kinds, run, fix, fetch }; add one by importing it here
// and listing its id in SEATS (scripts/lib/media-pack.mjs) so a job's `prefer` can name it.
import gemini from './gemini.mjs';
import chatgpt from './chatgpt.mjs';

export const seats = { gemini, chatgpt };
export default seats;
