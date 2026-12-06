import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Stack } from "./Stack.tsx";

describe("Stack", () => {
	it("lays children out in a row when horizontal", () => {
		const markup = renderToStaticMarkup(
			<Stack direction="horizontal">
				<span>a</span>
			</Stack>,
		);
		expect(markup).toContain('class="stack stack-horizontal"');
	});

	it("lays children out in a column by default", () => {
		expect(renderToStaticMarkup(<Stack />)).toContain(
			'class="stack stack-vertical"',
		);
	});

	it("puts the classes it is given after its own, so they override its look", () => {
		expect(
			renderToStaticMarkup(<Stack gap={12} className="gap-6 bg-surface" />),
		).toBe(
			'<div class="stack stack-vertical gap-6 bg-surface" style="--stack-gap:12px"></div>',
		);
	});
});
