# Using DOEsmith with an AI assistant

DOEsmith includes a [Model Context Protocol](https://modelcontextprotocol.io) server. An assistant such as Claude can suggest a design, make the run sheet, enter the results you give it, fit and reduce models and find the best settings. The numbers come from DOEsmith's engine, not from the language model, and you see the same project in the app.

In the app, choose **Connect AI** and copy the configuration. From source:

```json
{
  "mcpServers": {
    "doesmith": { "command": "node", "args": ["/path/to/doesmith/mcp/main.ts"] }
  }
}
```

Then ask, for example:

> I want to maximise the strength of a 3D-printed part. I can vary nozzle temperature 200–230 °C, layer height 0.1–0.3 mm and speed 40–80 mm/s, and I can print about 17 parts. Plan the experiment in DOEsmith.

> The results are in ~/Downloads/runs.xlsx. Which factors matter, and what settings are best if printing should also stay under an hour?

| Tool | What it does |
|---|---|
| `suggest_designs` | Designs that fit the factors, the aim and the number of runs |
| `list_projects`, `create_project`, `get_project`, `set_factors`, `set_responses` | Projects, factors, responses and their goals |
| `create_design` | Randomised run sheet; what it can estimate; aliases |
| `enter_results`, `import_runs`, `exclude_run` | Measured values from the person or a file |
| `power`, `add_runs`, `follow_up` | Is the design large enough; confirmation runs, centre points, axial runs, fold-over; the next experiment after screening |
| `model_summary`, `fit_model`, `reduce_model`, `diagnostics` | Model choice, ANOVA, equations, warnings, residuals, Box–Cox |
| `range_analysis` | K, k, R and best levels of orthogonal arrays |
| `predict`, `optimize` | Predictions with intervals; best settings for one or several goals |
| `report`, `export` | Text in English or Chinese; Word, Excel, CSV, R |
