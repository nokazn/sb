/** The board's layout of frames, shared by the board in the Preview and the server that places new mocks. */
import type { Position } from "./model.ts";
import {
	type Channel,
	call,
	type MoveStoryParams,
	type WriteMockResult,
} from "./protocol.ts";

/** The box a frame takes on the board at zoom 1, its title bar included. */
export const frameSize = { width: 440, height: 340 } as const;

const frameGap = 40;

/** Where a new mock goes: right of the frame that reaches furthest right, or the origin on an empty board. */
export function nextBoardPosition(positions: readonly Position[]): Position {
	const rightmost = positions.reduce<Position | undefined>(
		(best, position) =>
			best === undefined || position.x > best.x ? position : best,
		undefined,
	);
	return rightmost
		? { x: rightmost.x + frameSize.width + frameGap, y: rightmost.y }
		: { x: 0, y: 0 };
}

/**
 * Write a frame's position. A conflict means the file changed since the board read it, so read it
 * again and try once more with its current hash; a second conflict is the answer.
 */
export async function moveFrame(
	channel: Channel,
	move: MoveStoryParams,
): Promise<WriteMockResult> {
	const first = await call(channel, "moveStory", move);
	if (first.kind === "saved") return first;
	const { file } = await call(channel, "readMock", { path: move.path });
	return call(channel, "moveStory", { ...move, hash: file.hash });
}
