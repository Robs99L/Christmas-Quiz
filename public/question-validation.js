export const questionTypes = ['multiple-choice', 'text', 'number', 'tiebreaker'];
export const maxAnswerOptionLength = 500;

export function validateQuestionBank(config) {
  if (!config || typeof config.title !== 'string' || !config.title.trim() || config.title.length > 120 || !Array.isArray(config.questions)) throw Error('A quiz title and questions are required.');
  if (config.questions.length !== 13 || config.questions.slice(0, 12).some(q => q?.type === 'tiebreaker') || config.questions[12]?.type !== 'tiebreaker') throw Error('The quiz must contain 12 regular questions and a tiebreaker at position 13.');
  const ids = new Set();
  const questions = config.questions.map((q, index) => {
    if (!q || typeof q.id !== 'string' || !/^[a-zA-Z0-9_-]{1,40}$/.test(q.id) || ids.has(q.id)) throw Error(`Question ${index + 1}: Each question needs a unique ID.`);
    ids.add(q.id);
    return validateQuestion(q, index);
  });
  return { title: config.title.trim(), questions };
}

export function validateQuestion(q, index = 0) {
  const prefix = `Question ${index + 1}: `;
  const fail = message => { throw Error(prefix + message); };
  if (!questionTypes.includes(q.type)) fail('Unknown question type.');
  if (typeof q.prompt !== 'string' || !q.prompt.trim() || q.prompt.length > 500) fail('Enter a question with 1 to 500 characters.');
  if (!Number.isInteger(q.durationSeconds) || q.durationSeconds < 5 || q.durationSeconds > 600) fail('The time limit must be a whole number from 5 to 600 seconds.');
  for (const [field, limit] of [['category', 80], ['unit', 40], ['explanation', 2000]]) {
    if (q[field] !== undefined && (typeof q[field] !== 'string' || q[field].length > limit)) fail(`${field} must be text with at most ${limit} characters.`);
  }
  const result = { id: q.id, type: q.type, prompt: q.prompt.trim(), durationSeconds: q.durationSeconds };
  for (const field of ['category', 'unit', 'explanation']) if (q[field]?.trim()) result[field] = q[field].trim();
  if (q.type === 'multiple-choice') {
    if (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 6) fail('Enter 2 to 6 answer options.');
    q.options.forEach((option, i) => {
      if (typeof option !== 'string' || !option.trim() || option.length > maxAnswerOptionLength) fail(`Option ${'ABCDEF'[i]} must contain 1 to ${maxAnswerOptionLength} characters.`);
    });
    if (!Number.isInteger(q.correctAnswer) || q.correctAnswer < 0 || q.correctAnswer >= q.options.length) fail('The correct answer must refer to an existing option.');
    result.options = q.options.map(option => option.trim());
  } else if (q.type === 'text') {
    if (typeof q.correctAnswer !== 'string' || !q.correctAnswer.trim() || q.correctAnswer.length > 200) fail('Enter a correct text answer with 1 to 200 characters.');
    if (q.acceptedAnswers !== undefined && (!Array.isArray(q.acceptedAnswers) || q.acceptedAnswers.length > 20 || q.acceptedAnswers.some(answer => typeof answer !== 'string' || !answer.trim() || answer.length > 200))) fail('Use at most 20 accepted text alternatives, with 1 to 200 characters each.');
    if (q.acceptedAnswers?.length) result.acceptedAnswers = q.acceptedAnswers.map(answer => answer.trim());
  } else if (typeof q.correctAnswer !== 'number' || !Number.isFinite(q.correctAnswer) || Math.abs(q.correctAnswer) > Number.MAX_SAFE_INTEGER) fail('Enter a finite numeric answer within the supported range.');
  result.correctAnswer = q.type === 'text' ? q.correctAnswer.trim() : q.correctAnswer;
  return result;
}
