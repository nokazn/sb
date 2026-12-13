import {
	type CSSProperties,
	type FormEvent,
	type PointerEvent,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { STORY_INDEX_INVALIDATED } from "storybook/internal/core-events";
import { buildArgsParam } from "storybook/internal/router";
import { addons } from "storybook/preview-api";
import { frameSize, moveFrame } from "../board.ts";
import {
	editGlobal,
	type OpenStoryRequest,
	openStoryEvent,
} from "../canvas-protocol.ts";
import type { Position, ProjectPath } from "../model.ts";
import {
	type Catalog,
	type Channel,
	call,
	isWritablePath,
	mockNamePattern,
	type ReadMockResult,
} from "../protocol.ts";
import { isContainer } from "../tree.ts";

type StoryIndexEntry = {
	readonly id: string;
	readonly title: string;
	readonly name: string;
	readonly importPath: ProjectPath;
	readonly exportName: string;
};

type Loaded = {
	readonly catalog: Catalog;
	readonly entries: readonly StoryIndexEntry[];
	readonly files: ReadonlyMap<ProjectPath, ReadMockResult>;
	/** Files the board could not read, with the reason. */
	readonly failures: readonly string[];
};

type Frame = {
	readonly storyId: string;
	readonly label: string;
	readonly path: ProjectPath;
	readonly exportName: string;
	readonly position: Position;
	readonly hash: string;
	/** Why the editor cannot open the story, if it cannot. */
	readonly unsupported: string | undefined;
};

/** The board's pan, in screen pixels, and zoom. Neither is saved. */
type View = { readonly pan: Position; readonly zoom: number };

type Gesture =
	| { readonly kind: "pan"; readonly start: Position; readonly from: Position }
	| { readonly kind: "frame"; readonly frame: Frame; readonly start: Position };

const minimumZoom = 0.1;
const maximumZoom = 2;
/** Pointer travel, in px, before a press on a frame turns into moving it. */
const dragThreshold = 4;
const titleBarHeight = 28;
const toolbarHeight = 48;
const margin = 40;

const messageOf = (error: unknown) =>
	error instanceof Error ? error.message : String(error);

/** The stories of Storybook's `index.json`, skipping entries of another shape. */
function storyEntriesOf(index: unknown): StoryIndexEntry[] {
	const entries =
		typeof index === "object" && index !== null && "entries" in index
			? index.entries
			: undefined;
	if (typeof entries !== "object" || entries === null) return [];
	return Object.values(entries).flatMap((entry: Record<string, unknown>) =>
		entry.type === "story" &&
		entry.subtype !== "test" &&
		typeof entry.id === "string" &&
		typeof entry.title === "string" &&
		typeof entry.name === "string" &&
		typeof entry.importPath === "string" &&
		typeof entry.exportName === "string"
			? [
					{
						id: entry.id,
						title: entry.title,
						name: entry.name,
						importPath: entry.importPath,
						exportName: entry.exportName,
					},
				]
			: [],
	);
}

async function loadBoard(channel: Channel): Promise<Loaded> {
	const [catalog, index] = await Promise.all([
		call(channel, "catalog", {}),
		fetch("./index.json").then((response) => response.json() as unknown),
	]);
	const entries = storyEntriesOf(index).filter((entry) =>
		isWritablePath(entry.importPath, catalog.writableDirectories),
	);
	const reads = await Promise.all(
		[...new Set(entries.map((entry) => entry.importPath))].map((path) =>
			call(channel, "readMock", { path }).then(
				(result) => ({ path, result }) as const,
				(error: unknown) => ({ path, error: messageOf(error) }) as const,
			),
		),
	);
	return {
		catalog,
		entries,
		files: new Map(
			reads.flatMap((read) =>
				"result" in read ? [[read.path, read.result] as const] : [],
			),
		),
		failures: reads.flatMap((read) =>
			"error" in read ? [`${read.path}: ${read.error}`] : [],
		),
	};
}

function framesOf({ entries, files }: Loaded): Frame[] {
	return entries.flatMap((entry) => {
		const read = files.get(entry.importPath);
		const story = read?.file.stories.find(
			({ exportName }) => exportName === entry.exportName,
		);
		const unsupported = read?.unsupported.find(
			({ exportName }) => exportName === entry.exportName,
		);
		const placed = story ?? unsupported;
		if (!read || !placed) return [];
		return [
			{
				storyId: entry.id,
				label: `${entry.title} / ${entry.name}`,
				path: entry.importPath,
				exportName: entry.exportName,
				position: placed.board.position,
				hash: read.file.hash,
				unsupported: unsupported?.reason,
			},
		];
	});
}

/** The view that shows every frame at zoom 1 or less, below the toolbar. */
function fitView(frames: readonly Frame[], viewport: Position): View {
	if (frames.length === 0)
		return { pan: { x: margin, y: toolbarHeight }, zoom: 1 };
	const left = Math.min(...frames.map(({ position }) => position.x));
	const top = Math.min(...frames.map(({ position }) => position.y));
	const right = Math.max(
		...frames.map(({ position }) => position.x + frameSize.width),
	);
	const bottom = Math.max(
		...frames.map(({ position }) => position.y + frameSize.height),
	);
	const zoom = Math.max(
		minimumZoom,
		Math.min(
			1,
			(viewport.x - 2 * margin) / (right - left),
			(viewport.y - toolbarHeight - margin) / (bottom - top),
		),
	);
	return {
		pan: { x: margin - left * zoom, y: toolbarHeight - top * zoom },
		zoom,
	};
}

/** Zoom by `factor` and keep the board point under `point` where it is on the screen. */
function zoomAt(view: View, point: Position, factor: number): View {
	const zoom = Math.min(maximumZoom, Math.max(minimumZoom, view.zoom * factor));
	return {
		zoom,
		pan: {
			x: point.x - ((point.x - view.pan.x) / view.zoom) * zoom,
			y: point.y - ((point.y - view.pan.y) / view.zoom) * zoom,
		},
	};
}

function isOnScreen(position: Position, view: View, viewport: Position) {
	const left = view.pan.x + position.x * view.zoom;
	const top = view.pan.y + position.y * view.zoom;
	return (
		left < viewport.x &&
		top < viewport.y &&
		left + frameSize.width * view.zoom > 0 &&
		top + frameSize.height * view.zoom > 0
	);
}

/** The globals a frame's story renders with: the board's, without the editor's. */
function globalsParameter(globals: Readonly<Record<string, unknown>>) {
	const { [editGlobal]: _editing, ...shared } = globals;
	const parameter = buildArgsParam(undefined, shared);
	return parameter === "" ? "" : `&globals=${parameter}`;
}

const viewportSize = (): Position => ({
	x: window.innerWidth,
	y: window.innerHeight,
});

const pointOf = (event: { clientX: number; clientY: number }): Position => ({
	x: event.clientX,
	y: event.clientY,
});

const styles = {
	board: {
		position: "fixed",
		inset: 0,
		overflow: "hidden",
		background: "#e2e8f0",
		backgroundImage: "radial-gradient(#94a3b8 1px, transparent 1px)",
		backgroundSize: "24px 24px",
		font: "12px system-ui, sans-serif",
		color: "#0f172a",
		touchAction: "none",
	},
	toolbar: {
		position: "absolute",
		top: 0,
		left: 0,
		right: 0,
		height: toolbarHeight,
		display: "flex",
		gap: 8,
		alignItems: "center",
		padding: "0 12px",
		background: "#ffffffee",
		borderBottom: "1px solid #cbd5e1",
		zIndex: 1,
	},
	frame: {
		position: "absolute",
		width: frameSize.width,
		height: frameSize.height,
		display: "flex",
		flexDirection: "column",
		background: "#fff",
		border: "1px solid #94a3b8",
		borderRadius: 6,
		boxShadow: "0 2px 8px #0002",
		overflow: "hidden",
		cursor: "grab",
	},
	titleBar: {
		height: titleBarHeight,
		flex: "none",
		display: "flex",
		gap: 6,
		alignItems: "center",
		padding: "0 6px",
		borderBottom: "1px solid #cbd5e1",
		background: "#f8fafc",
	},
	title: {
		flex: 1,
		overflow: "hidden",
		textOverflow: "ellipsis",
		whiteSpace: "nowrap",
		textAlign: "left",
		border: "none",
		background: "none",
		font: "inherit",
		fontWeight: 600,
		cursor: "pointer",
		padding: 0,
	},
	content: { flex: 1, border: "none", width: "100%", pointerEvents: "none" },
	/** A form control drawn by the board, so a project's CSS reset such as Tailwind's leaves it visible. */
	control: {
		border: "1px solid #94a3b8",
		borderRadius: 4,
		padding: "2px 6px",
		background: "#fff",
		color: "#0f172a",
		font: "inherit",
	},
} satisfies Record<string, CSSProperties>;

const controlStyle = (disabled = false): CSSProperties => ({
	...styles.control,
	opacity: disabled ? 0.5 : 1,
});

/**
 * Every mock story in the writable directories as a frame at its saved place. A frame renders its
 * story in its own preview iframe, so the story's decorators and the board's globals apply.
 */
export function Board({
	globals,
}: {
	globals: Readonly<Record<string, unknown>>;
}) {
	const channel = useMemo(() => addons.getChannel(), []);
	const root = useRef<HTMLDivElement>(null);
	const [loaded, setLoaded] = useState<Loaded | null>(null);
	const [viewport, setViewport] = useState(viewportSize);
	const [view, setView] = useState<View | null>(null);
	const [gesture, setGesture] = useState<Gesture | null>(null);
	const [dragged, setDragged] = useState<{
		storyId: string;
		position: Position;
	} | null>(null);
	/** Positions sent to the server and not answered yet. */
	const [moving, setMoving] = useState<ReadonlyMap<string, Position>>(
		new Map(),
	);
	/** Frames that were on screen once; they stay loaded. */
	const [shown, setShown] = useState<ReadonlySet<string>>(new Set());
	const [message, setMessage] = useState<string | null>(null);
	const reload = useRef<() => Promise<void>>(async () => {});

	useEffect(() => {
		let latest = 0;
		const load = async () => {
			latest += 1;
			const ticket = latest;
			try {
				const next = await loadBoard(channel);
				if (ticket === latest) setLoaded(next);
			} catch (error) {
				setMessage(`The board could not load: ${messageOf(error)}`);
			}
		};
		reload.current = load;
		void load();
		channel.on(STORY_INDEX_INVALIDATED, load);
		const onResize = () => setViewport(viewportSize());
		window.addEventListener("resize", onResize);
		return () => {
			channel.off(STORY_INDEX_INVALIDATED, load);
			window.removeEventListener("resize", onResize);
		};
	}, [channel]);

	const frames = useMemo(() => (loaded ? framesOf(loaded) : []), [loaded]);

	useEffect(() => {
		if (loaded && view === null) setView(fitView(frames, viewport));
	}, [loaded, view, frames, viewport]);

	useEffect(() => {
		if (!view) return;
		const visible = frames.filter(
			({ storyId, position }) =>
				!shown.has(storyId) && isOnScreen(position, view, viewport),
		);
		if (visible.length > 0)
			setShown(
				(current) =>
					new Set([...current, ...visible.map(({ storyId }) => storyId)]),
			);
	}, [frames, view, viewport, shown]);

	useEffect(() => {
		const element = root.current;
		if (!element) return;
		const onWheel = (event: WheelEvent) => {
			event.preventDefault();
			setView(
				(current) =>
					current &&
					(event.ctrlKey || event.metaKey
						? zoomAt(current, pointOf(event), Math.exp(-event.deltaY / 200))
						: {
								...current,
								pan: {
									x: current.pan.x - event.deltaX,
									y: current.pan.y - event.deltaY,
								},
							}),
			);
		};
		element.addEventListener("wheel", onWheel, { passive: false });
		return () => element.removeEventListener("wheel", onWheel);
	}, []);

	const open = (frame: Frame, edit: boolean) => {
		const request: OpenStoryRequest = {
			importPath: frame.path,
			exportName: frame.exportName,
			edit,
		};
		channel.emit(openStoryEvent, JSON.stringify(request));
	};

	const move = async (frame: Frame, position: Position) => {
		setMoving((current) => new Map([...current, [frame.storyId, position]]));
		try {
			const result = await moveFrame(channel, {
				path: frame.path,
				exportName: frame.exportName,
				position,
				hash: frame.hash,
			});
			if (result.kind === "saved")
				setLoaded(
					(current) =>
						current && {
							...current,
							files: new Map([...current.files, [frame.path, result]]),
						},
				);
			else {
				setMessage(
					`${frame.label} changed on disk while it moved, so it stays where the file has it.`,
				);
				await reload.current();
			}
		} catch (error) {
			setMessage(`${frame.label} did not move: ${messageOf(error)}`);
		} finally {
			setMoving(
				(current) =>
					new Map(
						[...current].filter(([storyId]) => storyId !== frame.storyId),
					),
			);
		}
	};

	const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
		if (event.button !== 0 || !view) return;
		const storyId = (event.target as Element)
			.closest("[data-board-frame]")
			?.getAttribute("data-board-frame");
		const frame = frames.find((candidate) => candidate.storyId === storyId);
		event.currentTarget.setPointerCapture(event.pointerId);
		setGesture(
			frame
				? { kind: "frame", frame, start: pointOf(event) }
				: { kind: "pan", start: pointOf(event), from: view.pan },
		);
	};

	const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
		if (!gesture || !view) return;
		const offset = {
			x: event.clientX - gesture.start.x,
			y: event.clientY - gesture.start.y,
		};
		if (gesture.kind === "pan") {
			setView({
				...view,
				pan: { x: gesture.from.x + offset.x, y: gesture.from.y + offset.y },
			});
			return;
		}
		if (!dragged && Math.hypot(offset.x, offset.y) <= dragThreshold) return;
		setDragged({
			storyId: gesture.frame.storyId,
			position: {
				x: Math.round(gesture.frame.position.x + offset.x / view.zoom),
				y: Math.round(gesture.frame.position.y + offset.y / view.zoom),
			},
		});
	};

	const onPointerUp = () => {
		if (gesture?.kind === "frame" && dragged)
			void move(gesture.frame, dragged.position);
		setGesture(null);
		setDragged(null);
	};

	const positionOf = (frame: Frame) =>
		(dragged?.storyId === frame.storyId ? dragged.position : undefined) ??
		moving.get(frame.storyId) ??
		frame.position;

	return (
		<div
			ref={root}
			data-mock-board
			style={{
				...styles.board,
				cursor: gesture?.kind === "pan" ? "grabbing" : "default",
			}}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={onPointerUp}
		>
			{view && (
				<div
					style={{
						position: "absolute",
						left: 0,
						top: 0,
						transformOrigin: "0 0",
						transform: `translate(${view.pan.x}px, ${view.pan.y}px) scale(${view.zoom})`,
					}}
				>
					{frames.map((frame) => {
						const { x, y } = positionOf(frame);
						return (
							<div
								key={frame.storyId}
								data-board-frame={frame.storyId}
								style={{
									...styles.frame,
									left: x,
									top: y,
									zIndex: dragged?.storyId === frame.storyId ? 1 : undefined,
								}}
							>
								<div style={styles.titleBar}>
									<button
										type="button"
										data-board-open
										style={styles.title}
										title={`Go to ${frame.label}`}
										onPointerDown={(event) => event.stopPropagation()}
										onClick={() => open(frame, false)}
									>
										{frame.label}
									</button>
									<button
										type="button"
										data-board-edit
										disabled={frame.unsupported !== undefined}
										style={controlStyle(frame.unsupported !== undefined)}
										title={
											frame.unsupported ?? `Open ${frame.label} in the editor`
										}
										onPointerDown={(event) => event.stopPropagation()}
										onClick={() => open(frame, true)}
									>
										Edit
									</button>
								</div>
								{shown.has(frame.storyId) ? (
									<iframe
										title={frame.label}
										src={`iframe.html?id=${encodeURIComponent(frame.storyId)}&viewMode=story${globalsParameter(globals)}`}
										style={styles.content}
									/>
								) : (
									<div style={styles.content} />
								)}
							</div>
						);
					})}
				</div>
			)}
			<Toolbar
				loaded={loaded}
				view={view}
				message={message}
				onMessage={setMessage}
				onCreated={(request) =>
					channel.emit(openStoryEvent, JSON.stringify(request))
				}
				channel={channel}
			/>
		</div>
	);
}

function Toolbar({
	loaded,
	view,
	message,
	onMessage,
	onCreated,
	channel,
}: {
	loaded: Loaded | null;
	view: View | null;
	message: string | null;
	onMessage: (message: string | null) => void;
	onCreated: (request: OpenStoryRequest) => void;
	channel: Channel;
}) {
	const containers = (loaded?.catalog.components ?? []).filter(isContainer);
	const [name, setName] = useState("");
	const [component, setComponent] = useState<string | undefined>(undefined);
	const [creating, setCreating] = useState(false);
	const chosen = component ?? containers[0]?.name;

	const create = async (event: FormEvent) => {
		event.preventDefault();
		if (!chosen) return;
		if (!mockNamePattern.test(name)) {
			onMessage(
				`${name || "The name"} is not a PascalCase name, such as CheckoutPage.`,
			);
			return;
		}
		setCreating(true);
		try {
			const created = await call(channel, "createMock", {
				name,
				source: { kind: "blank", component: chosen },
			});
			onMessage(null);
			setName("");
			onCreated({
				importPath: created.path,
				exportName: created.exportName,
				edit: true,
			});
		} catch (error) {
			onMessage(messageOf(error));
		} finally {
			setCreating(false);
		}
	};

	return (
		<div
			style={styles.toolbar}
			onPointerDown={(event) => event.stopPropagation()}
		>
			<strong>Mocks board</strong>
			<form
				style={{ display: "flex", gap: 6, alignItems: "center" }}
				onSubmit={(event) => void create(event)}
			>
				<input
					aria-label="New mock name"
					placeholder="NewMock"
					style={controlStyle()}
					value={name}
					onChange={(event) => setName(event.target.value)}
				/>
				<select
					aria-label="Root component"
					style={controlStyle()}
					value={chosen ?? ""}
					onChange={(event) => setComponent(event.target.value)}
				>
					{containers.map(({ name: containerName }) => (
						<option key={containerName} value={containerName}>
							{containerName}
						</option>
					))}
				</select>
				<button
					type="submit"
					disabled={creating || !chosen}
					style={controlStyle(creating || !chosen)}
				>
					New mock
				</button>
			</form>
			<span style={{ opacity: 0.65 }}>
				{view ? `${Math.round(view.zoom * 100)}%` : "Loading…"} · drag the
				background to pan, ⌘ or Ctrl + wheel to zoom
			</span>
			{[message, ...(loaded?.failures ?? [])].flatMap((text) =>
				text ? (
					<span key={text} role="status" style={{ color: "#b91c1c" }}>
						{text}
					</span>
				) : (
					[]
				),
			)}
		</div>
	);
}
