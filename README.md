# sb: a mock editor on the Storybook canvas

Build screen mocks from your primitive components directly on the Storybook canvas. A mock is an
ordinary CSF file under `mocks/`. The editor reads the story's `render` JSX, lets you change it on
the canvas, and writes the change back into the same file. The CSF file stays the source of truth,
so you, an LLM agent, or the editor can each edit it.

## Run it

You need Node 26 and pnpm 12. The end-to-end check also needs Google Chrome.

```sh
pnpm install
pnpm storybook        # http://localhost:6006
```

| Command           | What it does                                                                                                                                                                                                                                                             |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm typecheck`  | Type-checks the project with `tsc`.                                                                                                                                                                                                                                      |
| `pnpm lint`       | Runs `biome check`. `pnpm format` applies its fixes.                                                                                                                                                                                                                     |
| `pnpm test`       | Runs the Vitest suites: CSF round trips, the preset channel, the session reducer, saving from the editor, reading and writing Tailwind classes, and loading Tailwind 4 and Tailwind 3 themes.                                                                            |
| `pnpm verify:e2e` | Starts `storybook dev` on port 6206 and drives headless Chrome through a full edit, the board, copying a story into a mock, and styling with Tailwind tokens. Screenshots and the saved diff go to `e2e-output/`. Set `CHROME_PATH` if Chrome is not in `/Applications`. |

## Edit a mock

1. Open a story under **Mocks** in the sidebar.
2. Press **Edit mock** in the toolbar. The **Mock editor** panel opens below the canvas.
3. Change the mock:
   - Drag a component from **Components** in the panel onto the canvas. An orange line shows where it lands. Inside a container, the order follows the container's real flex direction, so a horizontal `Stack` stays horizontal.
   - Click a component in the panel to insert it after the selection, or into the selection when it is a container.
   - Click a node on the canvas to select it, and edit its props in the panel. Typing into one text field makes one undo step, however many keys you press.
   - A component with a `className` prop gets style fields under it: background, text and border color, padding, horizontal and vertical padding, gap, radius, and font size. Pick a token of the Tailwind theme, or type a CSS value such as `#123456` to write an arbitrary value such as `bg-[#123456]`. A field changes only its own class, in place, so classes with a variant such as `hover:bg-white` and classes the fields do not cover stay as they are, in their order. The `className` text stays editable too. The canvas shows a picked class at once, before you save.
   - Drag a node on the canvas to move it. Near a node's edge, the drop goes beside the node instead of into it.
   - Press <kbd>Delete</kbd> to remove the selection, <kbd>⌘Z</kbd> to undo, and <kbd>⇧⌘Z</kbd> to redo. The panel has the same buttons.
4. Press **Save**. The editor writes the file, runs Biome on it, and keeps your selection and undo history.
5. Press **Done** to see the saved story render normally. With unsaved changes, **Done** asks before it drops them.

Switching to another story keeps unsaved changes. Open the story again and editing resumes where you left it. Reloading the page with unsaved changes asks first.

A save goes through when the file changed on disk in other places since you opened it, such as a frame moved on the board or another story edited by hand or by an LLM agent. The editor reads the file again and saves your edits on top of it. Only a change to the story you are editing stops the save; the panel then offers **Reload from file**.

## The board

Open **Mocks Board** at the top of the sidebar. It shows every story under the writable directories as a frame at its `parameters.board.position`. Each frame renders its story in its own preview, so the story's decorators and the toolbar globals, such as the theme, apply.

- Drag a frame to move it. The board writes the new position into the story's `parameters.board.position`.
- Drag the background to pan, and hold <kbd>⌘</kbd> or <kbd>Ctrl</kbd> while you turn the wheel to zoom. Neither is saved.
- Click a frame's title to go to its story, or **Edit** to open it in the editor. A story the editor cannot open has **Edit** turned off, and its tooltip says why.
- Type a PascalCase name, pick the root container, and press **New mock** to create `mocks/<Name>.stories.tsx` right of the rightmost frame. The editor opens it.

## Start a mock from an existing story

On a story outside the writable directories, such as `Components/Button`, the toolbar shows **Duplicate as mock**. Press it, type a PascalCase name, and press **Create mock**. It writes `mocks/<Name>.stories.tsx` with the title `Mocks/<Name>` and opens the copy in the editor. The original file is only read.

- An args-only story becomes one element with the story's and the meta's literal args.
- A story whose `render` is all in the editable subset is copied as it is.
- When the copy's root takes no elements as children, as a `Button` does, the form also asks for a container from the catalog, such as `Stack`. The container becomes the root and holds the copy as its only child, so you can place other components beside it. A root that is already a container stays the root, and the form does not ask.
- Any other story cannot be copied: the button is off, and the panel says why. That covers a `render` with hook calls or expression props, because the copy would refer to names the new file does not declare.

To start a mock by hand instead, add a story file under `mocks/` whose `render` returns JSX built from the components in `src/components/`.

## Configure it

`.storybook/main.ts` loads the preset from `src/mock-editor/preset.ts` with three options:

| Option                | Default                              | Meaning                                                                                                                                                                                                                                                                                                                                                       |
| --------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `writableDirectories` | `["mocks"]`                          | Directories whose story files the editor may read and write. The server refuses any other path, including a symlink that leads out of them.                                                                                                                                                                                                                   |
| `components`          | `["src/**/*.tsx", "!**/*.test.tsx"]` | Globs of the modules whose components the editor can place. A glob that starts with `!` excludes files. Story files are always excluded.                                                                                                                                                                                                                      |
| `tailwind`            | none                                 | The file Tailwind reads the theme from: the CSS entry for Tailwind 4, such as `src/styles.css`, or the config file for Tailwind 3. The installed `tailwindcss` decides which. Without it, `className` is a plain text field. If the theme fails to load, the palette still shows, `className` is a plain text field, and the panel shows the reason under it. |

The palette lists the components that Storybook's docgen found in the `components` modules. A component needs a story with `component` in its meta to appear.

The sample components in `src/components/` use Tailwind 4 through `src/styles.css`. Their own look sits in Tailwind's `components` layer, so a utility in a mock's `className` always overrides it.

## How it works

- **Server** (`src/mock-editor/server/`): `readMock` turns a CSF file into an editing tree, and `writeMock` splices only the changed parts back in. A save without edits leaves the file byte for byte the same, and a changed prop changes one line. Each save carries the hash of the file it was read from. When the file changed on disk since then, the save returns a conflict and writes nothing. `moveStory` writes one story's board position under the same hash check, `createMock` writes a new mock file and never overwrites one, and `checkMockSource` tells whether a story can be copied and whether the copy needs a container. `createMock` refuses a copy whose root takes no elements unless it names a container from the catalog.
- **Manager** (`src/mock-editor/manager/`): one reducer in `session.ts` holds the loaded file, the current tree, the undo and redo stacks, the selection, and the save status. After a conflict, it takes the file on disk as the new base when the edited story is unchanged there, and moves the ids of the tree, the selection, and both histories to the new file.
- **Board** (`src/mock-editor/preview/board.tsx`): the preset adds one story, `Mocks Board`, that lists the writable stories from Storybook's `index.json` and reads their positions through the preset. A move with a stale hash reads the file again and tries once more. Navigation goes to the Manager over the channel, which waits for the story to appear in Storybook's index before it selects it.
- **Tailwind** (`src/mock-editor/style.ts`, `src/mock-editor/server/tailwind.ts`): one registry maps each style property to its class root and token kind, and both reading a `className` and writing a field use it. The server loads the theme with the project's own Tailwind: the design system of `@tailwindcss/node` for Tailwind 4, `loadConfig` and `resolveConfig` for Tailwind 3. A Tailwind 4 token is a class of the property's root in Tailwind's class list whose generated CSS sets the property, so `bg-cover` is no color. While editing, the canvas asks the server to compile the tree's classes with the same Tailwind and adds that CSS in a `<style>`; after **Done**, the project's own Tailwind build styles the story.
- **Preview** (`src/mock-editor/preview/`): a decorator renders the tree with the real components in place of the story's own render. It loads a module from the `components` globs only when the tree places one of its components, so other modules there, such as an app's entry module, never run on the canvas. Story, meta, and project decorators still apply. An overlay finds each node's DOM through React's fiber tree, so the editor adds no wrapper elements.

## Limits

- The editor opens a story only when its `render` is an inline function that returns a component element. An args-only story or a `render` that returns a fragment shows the reason in the panel. To edit an args-only story in `mocks/`, duplicate a story instead.
- It edits elements whose tag is a named import from a component module, props with string, number, or boolean literals, and text children. Other code stays read-only and keeps its source: hook calls, expression props such as `onClick={...}`, expression children, and elements of other modules. You can move or delete read-only nodes, and the canvas shows read-only children as code chips.
- New imports follow the file's relative imports: `../src/components/Text.tsx` when they carry an extension, `../src/components/Text` when they do not or when there are none. A save removes the import of a component module that the edit left unused, and leaves other imports alone. Saved files go through Biome only.
- Frames have one fixed size, 440 × 340 at zoom 1, whatever their story renders. The board draws no arrows between screens.
- The style fields cover nine properties. A class with a modifier such as `bg-red-500/50`, a variant, `!`, or a configured Tailwind `prefix` stays in the `className` text, and no field shows it.
- The editor reads the theme again each time it opens a mock. With Tailwind 3 it reloads the config file itself, but not the files the config requires, so a change there needs a restart (untested).
- A class you save reaches Tailwind's build only when Tailwind scans the file. Tailwind skips gitignored files, and `src/styles.css` names its sources with `@source`.
- Generating components with an LLM is not built yet.
- The editor relies on Storybook internals: `core/docgen`, `experimental_serverChannel`, and the decorator context's `originalStoryFn`. It also reads React's fiber tree. It was built and checked against Storybook 11.0.0-rc.1, React 19.3, and headless Chrome. Firefox and Safari are unchecked.
