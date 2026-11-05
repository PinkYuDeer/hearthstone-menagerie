"""Create both catalogs from one pinned full cards.json; writes JSON to stdout only."""
import argparse
import importlib.util
import json
import pathlib


def module(name, filename):
    spec = importlib.util.spec_from_file_location(name, pathlib.Path(__file__).with_name(filename))
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--build", required=True)
    parser.add_argument("--input", required=True, type=pathlib.Path)
    parser.add_argument("--source-sha256", required=True)
    args = parser.parse_args()
    raw = args.input.read_bytes()
    metadata = module("metadata", "update-card-metadata.py").create_catalog(raw, args.build, args.source_sha256)
    definitions = module("definitions", "update-card-definitions.py").create_catalog(raw, args.build)
    print(json.dumps({"metadata": metadata, "definitions": definitions}, ensure_ascii=True, separators=(",", ":")))


if __name__ == "__main__":
    main()
