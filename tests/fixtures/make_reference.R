# Reference results from R (lm, drop1, rsm) for the test suite.
# Run: Rscript tests/fixtures/make_reference.R   (writes reference.json next to this script)
library(rsm); library(jsonlite)
args <- commandArgs(trailingOnly = FALSE)
dir <- dirname(sub("--file=", "", args[grep("--file=", args)]))
out <- list(R = R.version.string, rsm = as.character(packageVersion("rsm")))
info <- function(m, d) {
  a <- drop1(m, scope = . ~ ., test = "F")
  s <- summary(m)
  list(coef = as.list(coef(m)), se = as.list(s$coefficients[, 2]), p = as.list(s$coefficients[, 4]),
    sigma = s$sigma, r2 = s$r.squared, r2adj = s$adj.r.squared, press = sum((resid(m) / (1 - hatvalues(m)))^2),
    drop = list(term = rownames(a)[-1], ss = a[["Sum of Sq"]][-1], F = a[["F value"]][-1], p = a[["Pr(>F)"]][-1]),
    fitted = unname(fitted(m)), hat = unname(hatvalues(m)), rstudent = unname(rstudent(m)), cook = unname(cooks.distance(m)), student = unname(rstandard(m)))
}
options(contrasts = c("contr.sum", "contr.poly"))

# 1. Box-Behnken, three factors, five centre points (invented values with a known surface plus noise)
set.seed(9)
b <- as.data.frame(bbd(3, n0 = 5, randomize = FALSE, block = FALSE))[, c("x1", "x2", "x3")]
names(b) <- c("A", "B", "C")
b$y <- round(with(b, 60 + 4 * A - 2.5 * B + 1.2 * C + 1.8 * A * B - 0.4 * B * C - 5 * A^2 - 3.2 * B^2 - 1.1 * C^2 + rnorm(17, 0, 0.8)), 2)
m <- rsm(y ~ SO(A, B, C), data = b); lm1 <- lm(y ~ A * B + A * C + B * C + I(A^2) + I(B^2) + I(C^2), data = b)
s <- summary(m)
newp <- data.frame(A = 0.3, B = -0.2, C = 0.5)
out$bbd <- c(list(data = b), info(lm1, b), list(lof = unname(unlist(s$lof["Lack of fit", ])), pure = unname(unlist(s$lof["Pure error", 1:2])),
  xs = unname(s$canonical$xs), eigen = unname(s$canonical$eigen$values),
  ci = unname(predict(lm1, newp, interval = "confidence")[1, ]), pi = unname(predict(lm1, newp, interval = "prediction")[1, ])))

# 2. Central composite, two factors, two blocks: ChemReact, a published example in the rsm package (Myers et al.)
cr <- coded.data(ChemReact, x1 ~ (Time - 85) / 5, x2 ~ (Temp - 175) / 5)
cd <- data.frame(A = cr$x1, B = cr$x2, block = as.integer(cr$Block) - 1, y = cr$Yield)
cd$Bl <- factor(cd$block)
out$ccd <- c(list(data = cd[, c("A", "B", "block", "y")]), info(lm(y ~ Bl + A * B + I(A^2) + I(B^2), data = cd), cd))

# 3. 2^4 factorial without repeats: filtration rate (Montgomery, Design and Analysis of Experiments)
f <- expand.grid(A = c(-1, 1), B = c(-1, 1), C = c(-1, 1), D = c(-1, 1))
f$y <- c(45, 71, 48, 65, 68, 60, 80, 65, 43, 100, 45, 104, 75, 86, 70, 96)
out$filtration <- c(list(data = f, effects = as.list(2 * coef(lm(y ~ A * B * C * D, data = f))[-1])), info(lm(y ~ A * C + A * D, data = f), f))

# 4. Categories and a numeric factor
g <- expand.grid(A = c(-1, 0, 1), B = factor(c("p", "q", "r")), r = 1:2)
set.seed(3)
g$y <- round(20 + 3 * g$A + c(0, 2, -1)[g$B] + ifelse(g$B == "q", 1.5 * g$A, 0) + rnorm(18), 2)
out$mixed <- c(list(data = data.frame(A = g$A, B = as.integer(g$B) - 1, y = g$y)), info(lm(y ~ A * B + I(A^2), data = g), g))

# 5. Orthogonal array L9
l9 <- data.frame(A = rep(1:3, each = 3), B = rep(1:3, 3), C = c(1, 2, 3, 2, 3, 1, 3, 1, 2), y = c(31, 54, 38, 53, 49, 42, 57, 62, 64))
l9f <- transform(l9, A = factor(A), B = factor(B), C = factor(C))
out$l9 <- c(list(data = l9), info(lm(y ~ A + B + C, data = l9f), l9f))
write_json(out, file.path(dir, "reference.json"), digits = 12, auto_unbox = TRUE, pretty = TRUE)
