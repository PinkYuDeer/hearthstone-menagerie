"""Resolve development tool paths through the shared repository path module."""
import json
import pathlib
import subprocess


def repository_path(name: str) -> pathlib.Path:
    module = pathlib.Path(__file__).resolve().parent / "../../src/main/server/paths.mjs"
    script = "import { pathToFileURL } from 'node:url'; const m = await import(pathToFileURL(process.argv[1])); console.log(JSON.stringify(m[process.argv[2]]));"
    result = subprocess.run(["node", "--input-type=module", "-e", script, str(module.resolve()), name],
                            check=True, capture_output=True, text=True)
    return pathlib.Path(json.loads(result.stdout))
