export const BBEH_EVALUATOR_REVISION = "80d12ca916b7158f22293fcf3144f4d3d854d4be";

function stripOfficialBbehLatex(response: string): string {
  let result = response;
  if (result.startsWith("$") && result.endsWith("$")) result = result.slice(1, -1);
  if (result.includes("boxed{") && result.endsWith("}")) {
    result = result.split("boxed{", 2)[1]?.slice(0, -1) ?? result;
  }
  if (result.includes("text{") && result.endsWith("}")) {
    result = result.split("text{", 2)[1]?.slice(0, -1) ?? result;
  }
  if (result.includes("texttt{") && result.endsWith("}")) {
    result = result.split("texttt{", 2)[1]?.slice(0, -1) ?? result;
  }
  return result;
}

function extractOfficialBbehAnswer(sample: string): string {
  const answerPrefixes = [
    "The answer is:",
    "The final answer is ",
    "The final answer is: ",
    "The answer is ",
  ];
  let answer = sample;
  for (const prefix of answerPrefixes) {
    if (answer.includes(prefix)) answer = answer.split(prefix).at(-1)?.trim() ?? answer;
  }
  if (answer.endsWith(".")) answer = answer.slice(0, -1);
  return stripOfficialBbehLatex(answer);
}

function parsePythonFloat(value: string): number {
  if (/^[+-]?(?:inf|infinity)$/i.test(value)) return value.startsWith("-") ? -Infinity : Infinity;
  if (/^[+-]?nan$/i.test(value)) return NaN;
  return Number(value);
}

function isPythonFloatEquality(left: string, right: string): boolean {
  const pythonFloatPattern =
    /^[+-]?(?:nan|inf(?:inity)?|(?:(?:\d+\.?\d*)|(?:\.\d+))(?:e[+-]?\d+)?)$/i;
  return (
    pythonFloatPattern.test(left) &&
    pythonFloatPattern.test(right) &&
    parsePythonFloat(left) === parsePythonFloat(right)
  );
}

function isOfficialBbehFuzzyMatch(prediction: string, reference: string): boolean {
  if (prediction === reference) return true;
  if (prediction.length === 3 && prediction.startsWith("(") && prediction.endsWith(")")) {
    return prediction[1] === reference;
  }
  if (reference.length === 3 && reference.startsWith("(") && reference.endsWith(")")) {
    return reference[1] === prediction;
  }
  if (
    isPythonFloatEquality(prediction, reference) ||
    prediction.replaceAll("'", "") === reference.replaceAll("'", "") ||
    `[${reference}]` === prediction ||
    `[${prediction}]` === reference
  )
    return true;
  return prediction.endsWith("?") && prediction.slice(0, -1) === reference;
}

/** Matches bbeh/evaluate.py at BBEH_EVALUATOR_REVISION. */
export function isBbehOfficialAnswerCorrect(sample: string, reference: string): boolean {
  let prediction = extractOfficialBbehAnswer(sample.trim()).toLocaleLowerCase("en-US");
  prediction = prediction.replaceAll(", ", ",").replaceAll("**", "");
  prediction = prediction.split("\n", 1)[0] ?? "";
  if (prediction.endsWith(".")) prediction = prediction.slice(0, -1);
  const normalizedReference = reference.trim().toLocaleLowerCase("en-US").replaceAll(", ", ",");
  return isOfficialBbehFuzzyMatch(prediction, normalizedReference);
}
