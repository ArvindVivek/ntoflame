# speedscope files against speedscope's own file-format schema (2026-12-01)

What was checked: the two speedscope files `ntoflame view --no-open` wrote from the QNX
SQLite recordings, against the JSON schema that speedscope publishes for its file format
(https://www.speedscope.app/file-format-schema.json, 9,046 bytes, fetched the same day;
speedscope on npm was 1.25.0). The validator is ajv 8 with the schema as published (strict
mode off, as the schema uses `title` annotations). Nothing here opens the speedscope web
app: it is the format check, which is what the app's importer relies on.

```
$ npm i ajv@8        # in a scratch directory, not in this repo
$ node v.cjs evidence/demo/st1-wall.speedscope.json evidence/demo/st1-cpu.speedscope.json
VALID   evidence/demo/st1-wall.speedscope.json  (1 profile(s), 130 frames)
VALID   evidence/demo/st1-cpu.speedscope.json  (1 profile(s), 105 frames)
```

`v.cjs` is ten lines: `new Ajv({strict:false, allErrors:true}).compile(schema)`, then
`validate(JSON.parse(file))` for each argument. Both files are valid.

The repository's own test (`tests/host/speedscope.test.ts`) checks the same structure
(required fields, frame indices in range, sample weights) with no network.
