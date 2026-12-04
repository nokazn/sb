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

| Command           | What it does                                                                                                                                                                                   |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm typecheck`  | Type-checks the project with `tsc`.                                                                                                                                                            |
| `pnpm lint`       | Runs `biome check`. `pnpm format` applies its fixes.                                                                                                                                           |
| `pnpm test`       | Runs the Vitest suites: CSF round trips, the preset channel, the session reducer.                                                                                                              |
| `pnpm verify:e2e` | Starts `storybook dev` on port 6206 and drives headless Chrome through a full edit. Screenshots and the saved diff go to `e2e-output/`. Set `CHROME_PATH` if Chrome is not in `/Applications`. |

## Edit a mock

1. Open a story under **Mocks** in the sidebar.
2. Press **Edit mock** in the toolbar. The **Mock editor** panel opens below the canvas.
3. Change the mock:
   - Drag a component from **Components** in the panel onto the canvas. An orange line shows where it lands. Inside a container, the order follows the container's real flex direction, so a horizontal `Stack` stays horizontal.
   - Click a component in the panel to insert it after the selection, or into the selection when it is a container.
   - Click a node on the canvas to select it, and edit its props in the panel. Typing into one text field makes one undo step, however many keys you press.
   - Drag a node on the canvas to move it. Near a node's edge, the drop goes beside the node instead of into it.
   - Press <kbd>Delete</kbd> to remove the selection, <kbd>⌘Z</kbd> to undo, and <kbd>⇧⌘Z</kbd> to redo. The panel has the same buttons.
4. Press **Save**. The editor writes the file, runs Biome on it, and keeps your selection and undo history.
5. Press **Done** to see the saved story render normally. With unsaved changes, **Done** asks before it drops them.

Switching to another story keeps unsaved changes. Open the story again and editing resumes where you left it. Reloading the page with unsaved changes asks first.

To start a new mock, add a story file under `mocks/` whose `render` returns JSX built from the components in `src/components/`.

## Configure it

`.storybook/main.ts` loads the preset from `src/mock-editor/preset.ts` with two options:

| Option                | Default                              | Meaning                                                                                                                                     |
| --------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `writableDirectories` | `["mocks"]`                          | Directories whose story files the editor may read and write. The server refuses any other path, including a symlink that leads out of them. |
| `components`          | `["src/**/*.tsx", "!**/*.test.tsx"]` | Globs of the modules whose components the editor can place. A glob that starts with `!` excludes files. Story files are always excluded.    |

The palette lists the components that Storybook's docgen found in those modules. A component needs a story with `component` in its meta to appear.

## How it works

- **Server** (`src/mock-editor/server/`): `readMock` turns a CSF file into an editing tree, and `writeMock` splices only the changed parts back in. A save without edits leaves the file byte for byte the same, and a changed prop changes one line. Each save carries the hash of the file it was read from. When the file changed on disk since then, the save returns a conflict and writes nothing.
- **Manager** (`src/mock-editor/manager/`): one reducer in `session.ts` holds the loaded file, the current tree, the undo and redo stacks, the selection, and the save status.
- **Preview** (`src/mock-editor/preview/`): a decorator renders the tree with the real components in place of the story's own render. It loads a module from the `components` globs only when the tree places one of its components, so other modules there, such as an app's entry module, never run on the canvas. Story, meta, and project decorators still apply. An overlay finds each node's DOM through React's fiber tree, so the editor adds no wrapper elements.

## Limits

- The editor opens a story only when its `render` is an inline function that returns a component element. An args-only story or a `render` that returns a fragment shows the reason in the panel.
- It edits elements whose tag is a named import from a component module, props with string, number, or boolean literals, and text children. Other code stays read-only and keeps its source: hook calls, expression props such as `onClick={...}`, expression children, and elements of other modules. You can move or delete read-only nodes, and the canvas shows read-only children as code chips.
- New imports follow the file's relative imports: `../src/components/Text.tsx` when they carry an extension, `../src/components/Text` when they do not or when there are none. A save removes the import of a component module that the edit left unused, and leaves other imports alone. Saved files go through Biome only.
- Board placement, Tailwind tokens, and generating components with an LLM are not built yet.
- The editor relies on Storybook internals: `core/docgen`, `experimental_serverChannel`, and the decorator context's `originalStoryFn`. It also reads React's fiber tree. It was built and checked against Storybook 11.0.0-rc.1, React 19.3, and headless Chrome. Firefox and Safari are unchecked.
