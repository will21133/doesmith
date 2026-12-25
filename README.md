# DOEsmith

**Free, open-source design of experiments (DOE) for Mac and Windows.** Say what you can vary, get a run sheet with as few runs as possible, enter the results, and see which factors matter and which settings are best. A modern alternative to Design-Expert and the DOE part of Minitab, with an MCP server so AI assistants can plan and analyse experiments with you.

[Download](https://github.com/will21133/doesmith/releases/latest) · [中文说明](docs/README.zh-CN.md) · [Connect an AI assistant](#use-it-with-an-ai-assistant-mcp) · [FAQ](#faq)

![DOEsmith: a response surface and a contour plot of the strength of a 3D-printed part](docs/images/screenshot.jpg)

## Why

Changing one factor at a time wastes runs and misses interactions. Designed experiments do better, but the usual software costs hundreds to thousands of dollars, and the free route is writing R code. DOEsmith covers what most theses and lab projects need, explains itself in plain words, and works offline.

It is made for students, researchers and engineers in chemistry, materials, food technology, mechanical and process engineering, and manufacturing.

## What it does

**1. Design**
- Tells you which designs fit your factors and your question, how many runs each takes, and what it can and cannot tell.
- **Response surfaces**: Box–Behnken, central composite (rotatable or face-centred), D-optimal with any mix of numbers and categories.
- **Screening**: full and fractional two-level factorial with resolution and alias structure, Plackett–Burman.
- **Orthogonal arrays** (Taguchi): L4, L8, L9, L12, L16, L18, L25, L27.
- **Power**: will these runs find the effect that matters to you? If not, how many repeats would.
- Centre points, repeats, blocks, random run order. A run sheet to print or fill in Excel.

**2. Results**: type or paste them like in a spreadsheet, open the run sheet you filled in, or import a finished table (Excel, CSV, SPSS). Go on step by step: add centre points, axial runs (screening becomes a response surface) or a fold-over without losing what you have.

**3. Analysis**
- Analysis of variance with lack of fit, a curvature test from centre points, R², adjusted and predicted R², adequate precision, coefficients with confidence intervals and VIF, equations in coded and real units.
- Which model the data support (linear, interactions, quadratic, cubic); choose terms with a click, or let non-significant ones be removed.
- 3D response surface you can turn, contour, main effect, interaction and Pareto plots; half-normal plot with Lenth's method when there are no repeats; residual checks; Box–Cox.
- **Range analysis** (K, k, R, order of importance, best combination) for orthogonal arrays.
- Warnings in plain language: lack of fit, over-fitting, outliers, effects the design cannot tell apart.

**4. Best settings**: goals for one or several responses (largest, smallest, target, within limits) with weights and limits on the factors; desirability; sliders to try any settings; an overlay plot of the region where all limits are met and how far each factor can move; confirmation runs with one click and a check of their results against the prediction. After screening, start the next experiment with the factors that matter.

**For your paper or report**: Word file with text, three-line tables and plots; Excel; plots as PNG or SVG; an R script that repeats the analysis.

In English and Chinese. Your data stays on your computer.

## Download

| | |
|---|---|
| Mac with Apple silicon (M1 or later) | `DOEsmith_…_arm64.dmg` |
| Mac with Intel | `DOEsmith_…_x86_64.dmg` |
| Windows 10 / 11 | `DOEsmith_…_x64-setup.exe` |

Get them from the [latest release](https://github.com/will21133/doesmith/releases/latest). The apps are not signed with a paid certificate. On a Mac, the first time, open **System Settings → Privacy & Security** and choose **Open Anyway**. On Windows choose **More info → Run anyway**.

## Which design should I use?

| Question | Factors | Usual choice |
|---|---|---|
| Which of many factors matter? | 4–11 | Fractional factorial of resolution IV or higher; Plackett–Burman if runs are very scarce |
| What are the best settings? | 2 | Central composite (13 runs) |
| | 3 | Box–Behnken (17 runs) |
| | 4–5 | Box–Behnken or face-centred central composite |
| | with categories | D-optimal |
| Which of 3–5 levels is best, factor by factor? | 3–13 | Orthogonal array: L9, L16', L18, L25, L27 |

With many factors, screen first and optimise the two to four that matter.

## Use it with an AI assistant (MCP)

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

## Accuracy

The test suite compares DOEsmith with R (`lm`, `drop1` and the `rsm` package) for Box–Behnken and blocked central composite designs, a two-level factorial, categories and an orthogonal array: sums of squares, F and p values, lack of fit, coefficients, leverage, studentised residuals, Cook's distance, PRESS, prediction intervals and the stationary point agree to 7 digits. Textbook examples are included: ChemReact (Myers, Montgomery & Anderson-Cook), the filtration rate experiment (Montgomery) with Lenth's method, and a classic L9 range analysis. All orthogonal arrays and factorial designs are checked for balance and orthogonality. The reference values are made by [`make_reference.R`](tests/fixtures/make_reference.R).

## FAQ

**Is DOEsmith a free alternative to Design-Expert?** Yes, for factorial, response surface, orthogonal and D-optimal designs and their analysis. Mixture designs and split-plot designs are not available yet.

**Can I analyse an experiment I have already done?** Yes. Make a new experiment, choose *I already have results*, and mark which columns are factors and which were measured. It does not open `.dxpx` files: export the table from Design-Expert first.

**Do I get the same numbers as Design-Expert?** The analysis of variance uses partial (type III) sums of squares, as Design-Expert does by default, and the same fit statistics. Settings of the optimum can differ slightly when several are equally good.

**Why are there no p values?** All runs were used by the model. Remove small terms (the half-normal plot shows which effects stand out), or add centre points or repeats.

**How many runs do I need?** The design page shows the runs of every option and how many degrees of freedom are left to check the model and to measure error.

**Can I cite it?** See [CITATION.cff](CITATION.cff).

## Run from source

Node.js 22.18 or later:

```bash
git clone https://github.com/will21133/doesmith.git
cd doesmith
npm install
npm run app
```

`npm test` runs the tests. `npm run desktop` builds the Mac app, `npm run desktop:win` the Windows installer (Rust needed). The engine is in `core/` (TypeScript, no dependencies), the local service in `app/`, the MCP server in `mcp/`, the interface in `web/`.

## Related tools

From the same author, all free and open source ([website](https://will21133.github.io)): [Plotsmith](https://github.com/will21133/plotsmith) (scientific figures and curve fitting) · [Semsmith](https://github.com/will21133/semsmith) (structural equation models) · [Qualsmith](https://github.com/will21133/qualsmith) (interviews and qualitative coding) · [Powersmith](https://github.com/will21133/powersmith) (sample size and power) · [Effismith](https://github.com/will21133/effismith) (efficiency analysis, DEA) · [Tidysmith](https://github.com/will21133/tidysmith) (data cleaning) · [Tracesmith](https://github.com/will21133/tracesmith) (numbers from chart images) · [Phylo Studio](https://github.com/will21133/phylo-studio) (phylogenetic trees).

## Licence

GPL-3.0-or-later.
