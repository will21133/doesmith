# DOEsmith: design of experiments and response surfaces

Find the best settings with as few experiments as possible. Say what you can vary, do the runs it lists, type in the results, and see which factors matter and where the optimum is. Free, in the browser or on Mac, Windows and Linux.

[**Use it in the browser**](https://will21133.github.io/doesmith/online/) · [**Download**](https://github.com/will21133/doesmith/releases/latest) · [How the numbers are checked](https://will21133.github.io/checks/) · [中文](docs/README.zh-CN.md)

![Three factors, a Box-Behnken design with 17 runs, the analysis of variance, the response surface and the best settings](docs/images/demo.gif)

The example in the animation is a 3D-printed part: nozzle temperature, layer height and print speed, 17 runs, then the settings that make it strong without taking all day. The same steps work for a chemical reaction, a recipe or a machine.

It handles Box-Behnken and central composite designs, screening designs for many factors, orthogonal arrays (L4 to L27) with range analysis, and D-optimal designs with categories. Design-Expert is the usual program for this; it does more and has to be paid for.

## Which design do I need?

| Question | Factors | Usual choice |
|---|---|---|
| Which of many factors matter at all? | 4–11 | Fractional factorial, or Plackett–Burman when runs are scarce |
| What are the best settings? | 2 | Central composite, 13 runs |
| | 3 | Box–Behnken, 17 runs |
| | 4–5 | Box–Behnken or face-centred composite |
| Which of three to five levels is best? | 3–13 | Orthogonal array |

With many factors, screen first and optimise the two to four that matter.

## Three ways to fool yourself

- **A high R² with a significant lack of fit.** The model misses something. Look at the residuals.
- **An optimum on the edge of the range.** The real one is probably outside. Shift the range and go on.
- **No confirmation runs.** The prediction is only a calculation until you have made the thing. One click adds the runs and compares them with the prediction interval.

The program points these out, but the judgement is yours.

## Checked against R

Sums of squares, F and p values, lack of fit, coefficients, prediction intervals and more agree with R (`lm`, `drop1`, `rsm`) to 7 digits, including textbook examples. It uses partial sums of squares, the default of Design-Expert, but has not been compared with that program directly.

**Not possible yet:** mixture designs and split plots. `.dxpx` files cannot be opened; export a table first.

## Install

[Download](https://github.com/will21133/doesmith/releases/latest) `arm64.dmg` for a Mac with an M-series chip, `x86_64.dmg` for a Mac with Intel, or `x64-setup.exe` for Windows 10 or 11. For Linux there is a `.deb` (Ubuntu 22.04 or newer) and an `.AppImage`.

The first start brings a warning, because I have not bought a developer certificate. Mac: **System Settings → Privacy & Security → Open Anyway**. Windows: **More info → Run anyway**. The installers are built in public by [GitHub Actions](https://github.com/will21133/doesmith/actions) from the code here. It works offline and has no account. It goes online only when you ask it to check for a new version, and then it asks GitHub for the version number and nothing more.

## With an AI assistant

If you use Claude or another assistant that supports MCP, you can describe the experiment in words and let it set up the design, enter results and read the analysis with you. [How to connect it](docs/ai-assistants.md). Everything works without one.

## FAQ

**Can I analyse an experiment I have already done?** Yes. Make a new experiment, choose *I already have results*, and mark which columns are factors and which were measured. It does not open `.dxpx` files: export the table from Design-Expert first.

**Why are there no p values?** All runs were used by the model. Remove small terms (the half-normal plot shows which effects stand out), or add centre points or repeats.

**How many runs do I need?** The design page shows the runs of every option and how many degrees of freedom are left to check the model and to measure error.

<details>
<summary><b>Everything it can do, in detail</b></summary>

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

</details>

## Running from source

Node.js 22.18 or newer.

```bash
git clone https://github.com/will21133/doesmith.git
cd doesmith && npm install
npm run app     # opens in your browser
npm test
```

## How it was made

I am a student and wrote this with a lot of help from AI coding tools; the commit history shows it. The numbers are tested against R rather than taken on trust.

## Related tools

From the same author, all free and open source ([website](https://will21133.github.io)): [Plotsmith](https://github.com/will21133/plotsmith) (scientific figures and curve fitting) · [Semsmith](https://github.com/will21133/semsmith) (structural equation models) · [Qualsmith](https://github.com/will21133/qualsmith) (interviews and qualitative coding) · [Powersmith](https://github.com/will21133/powersmith) (sample size and power) · [Effismith](https://github.com/will21133/effismith) (efficiency analysis, DEA) · [Tidysmith](https://github.com/will21133/tidysmith) (data cleaning) · [Tracesmith](https://github.com/will21133/tracesmith) (numbers from chart images) · [Phylo Studio](https://github.com/will21133/phylo-studio) (phylogenetic trees).

## Licence

GPL-3.0-or-later. To cite DOEsmith, use the [citation file](CITATION.cff).
