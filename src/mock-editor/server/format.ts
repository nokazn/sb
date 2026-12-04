import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import type { ProjectPath } from "../model.ts";

const biomeBin = createRequire(import.meta.url).resolve(
	"@biomejs/biome/bin/biome",
);

/**
 * Format `source` as the file at `path` with the project's Biome configuration: formatting and
 * import sorting, no lint fixes. Rejects when Biome cannot parse the source.
 */
export function formatWithBiome(
	source: string,
	path: ProjectPath,
	projectRoot: string,
): Promise<string> {
	return new Promise((resolve, reject) => {
		const child = execFile(
			process.execPath,
			[
				biomeBin,
				"check",
				"--write",
				"--linter-enabled=false",
				`--stdin-file-path=${path}`,
			],
			{ cwd: projectRoot },
			(error, stdout, stderr) => {
				if (error) reject(new Error(`biome failed on ${path}: ${stderr}`));
				else resolve(stdout);
			},
		);
		child.stdin?.end(source);
	});
}
