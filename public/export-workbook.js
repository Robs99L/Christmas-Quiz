import { QUIZ_TITLE } from './quiz-title.js';
import { phaseLabel, questionTypeLabel, teamLabel } from './ui.js';

const timestampFormat = 'yyyy-mm-dd hh:mm:ss" UTC"';
const date = value => value == null ? null : new Date(Number(value));
const numeric = value => value == null ? null : Number(value);
const answerLabel = (question, value) => value == null ? null : question.type === 'multiple-choice' ? question.options[value] : value;
const estimate = question => ['number', 'tiebreaker'].includes(question.type);

function addTable(workbook, name, columns, rows, frozenColumns = 0) {
  const sheet = workbook.addWorksheet(name, {
    views: [{ state: 'frozen', xSplit: frozenColumns, ySplit: 1 }],
    properties: { defaultRowHeight: 22 },
  });
  sheet.columns = columns.map(([key, header, width, format]) => ({ key, header, width, style: { ...(format ? { numFmt: format } : {}), alignment: { vertical: 'top', wrapText: true } } }));
  sheet.addRows(rows);
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, sheet.rowCount), column: columns.length } };
  const header = sheet.getRow(1);
  header.height = 32;
  header.eachCell(cell => {
    cell.font = { name: 'Calibri', bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF174D3D' } };
  });
  sheet.eachRow((row, index) => {
    if (index === 1) return;
    let lines = 1;
    row.eachCell(cell => {
      cell.font = { name: 'Calibri', size: 11 };
      if (index % 2 === 0) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF0F4EC' } };
      if (typeof cell.value === 'string') {
        lines = Math.max(lines, cell.value.split('\n').reduce((total, line) => total + Math.max(1, Math.ceil(line.length / (sheet.getColumn(cell.col).width * 0.9))), 0));
      }
    });
    row.height = Math.min(180, Math.max(22, lines * 15 + 8));
    if (name === 'Answers') {
      const cell = row.getCell('status');
      const color = { Correct: 'FFE3EFDE', Incorrect: 'FFF9E5E2', 'No answer': 'FFF5ECD9' }[cell.value];
      if (color) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color } };
    }
  });
  return sheet;
}

// Workbook is supplied by ExcelJS; keeping data assembly separate also allows
// round-trip verification without loading the browser bundle in Node.
export function createResultsWorkbook(data, Workbook) {
  const workbook = new Workbook();
  workbook.creator = QUIZ_TITLE;
  workbook.title = data.title;
  workbook.created = date(data.exportedAt);
  const questions = [...data.questions].sort((a, b) => a.position - b.position);
  const regular = questions.filter(q => q.type !== 'tiebreaker');
  const final = questions.find(q => q.type === 'tiebreaker');
  const finalists = new Set(data.finalists);
  const answers = new Map(data.answers.map(a => [`${a.playerId}:${a.questionId}`, a]));
  const answersByPlayer = new Map(data.players.map(p => [p.id, data.answers.filter(a => a.playerId === p.id)]));
  const scoredIds = new Set(regular.filter(q => q.revealed).map(q => q.id));
  const estimateIds = new Set(regular.filter(q => q.type === 'number' && q.revealed).map(q => q.id));

  addTable(workbook, 'Overview', [['item', 'Item', 30], ['value', 'Value', 100]], [
    { item: 'Quiz', value: data.title },
    { item: 'Exported at (UTC)', value: date(data.exportedAt).toISOString() },
    { item: 'Session ID', value: data.sessionId },
    { item: 'Current phase', value: phaseLabel(data.phase) },
    { item: 'Current question', value: data.questionNumber },
    { item: 'Registered players', value: data.players.length },
    { item: 'Submitted answers', value: data.answers.length },
    { item: 'Revealed regular questions', value: regular.filter(q => q.revealed).length },
    { item: 'Scores', value: 'Only revealed questions award points. Awaiting reveal means an answer has not yet been scored.' },
    { item: 'Team ranking', value: 'Ranked by average points across all registered team members, including those with no answers. Equal averages share a rank.' },
    { item: 'Estimates', value: 'Ranked by absolute difference. Equal differences share a rank; subsequent positions are skipped. Ranks 1–5 award 5–1 points.' },
    { item: 'Tiebreaker', value: 'Separate final ranking for selected finalists. Tiebreaker results do not add to regular player or team points.' },
    { item: 'Missing answers', value: 'Answers contains one row per registered player and question. Not asked, Not eligible and No answer are identified separately.' },
    { item: 'Manual review', value: 'Marked correct / Marked incorrect records the host decision. Automatic uses the correct answer and accepted alternatives.' },
    { item: 'Time zone', value: 'All timestamps use UTC.' },
  ]);

  addTable(workbook, 'Teams', [
    ['rank', 'Rank', 10], ['team', 'Team', 30], ['count', 'Registered players', 20],
    ['average', 'Average points', 20, '0.00'], ['total', 'Total points', 18, '0'],
  ], data.teams.map(team => ({ ...team, team: teamLabel(team.name), average: numeric(team.average), total: numeric(team.total) })), 2);

  addTable(workbook, 'Players', [
    ['rank', 'Rank', 10], ['name', 'Player', 26], ['team', 'Team', 28],
    ['points', 'Total points', 16, '0'], ['submitted', 'Regular answers submitted', 22],
    ['correct', 'Correct MC / text answers', 22], ['estimatePoints', 'Estimate points', 18, '0'],
    ...regular.map(q => [q.id, `Q${String(q.position).padStart(2, '0')} points`, 14, '0']),
    ['finalist', 'Finalist', 12], ['finalRank', 'Tiebreaker rank', 18],
    ['finalDifference', 'Tiebreaker difference', 22], ['joinedAt', 'Joined at (UTC)', 25, timestampFormat], ['id', 'Player ID', 40],
  ], data.players.map(player => {
    const rows = answersByPlayer.get(player.id);
    const finalAnswer = final && answers.get(`${player.id}:${final.id}`);
    return {
      ...player, team: teamLabel(player.team), points: numeric(player.points),
      submitted: rows.filter(a => a.questionId !== final?.id).length,
      correct: rows.filter(a => scoredIds.has(a.questionId) && a.correct === true).length,
      estimatePoints: rows.filter(a => estimateIds.has(a.questionId)).reduce((total, a) => total + Number(a.points), 0),
      ...Object.fromEntries(regular.map(q => [q.id, q.revealed ? Number(answers.get(`${player.id}:${q.id}`)?.points ?? 0) : null])),
      finalist: finalists.has(player.id) ? 'Yes' : 'No',
      finalRank: final?.revealed ? numeric(finalAnswer?.rank) : null,
      finalDifference: final?.revealed ? numeric(finalAnswer?.difference) : null,
      joinedAt: date(player.joinedAt),
    };
  }), 3);

  const detailRows = data.players.flatMap(player => questions.map(q => {
    const answer = answers.get(`${player.id}:${q.id}`);
    const asked = q.position <= data.questionNumber;
    const eligible = q.type !== 'tiebreaker' || finalists.has(player.id);
    const scored = q.revealed && eligible;
    const status = !asked ? 'Not asked' : !eligible ? 'Not eligible' : !answer ? 'No answer'
      : !q.revealed ? 'Awaiting reveal' : q.type === 'tiebreaker' ? 'Final ranking'
        : estimate(q) ? 'Estimate ranked' : answer.correct ? 'Correct' : 'Incorrect';
    return {
      team: teamLabel(player.team), name: player.name, playerId: player.id,
      questionNumber: q.position, questionId: q.id, type: questionTypeLabel(q.type), question: q.prompt,
      answer: answerLabel(q, answer?.value), option: q.type === 'multiple-choice' && answer ? Number(answer.value) + 1 : null,
      solution: answerLabel(q, q.correctAnswer), unit: q.unit || '', status,
      correct: scored && answer && !estimate(q) ? answer.correct ? 'Yes' : 'No' : '',
      points: scored ? Number(answer?.points ?? 0) : null,
      review: q.type === 'text' && answer ? answer.override === true ? 'Marked correct' : answer.override === false ? 'Marked incorrect' : 'Automatic' : '',
      difference: scored ? numeric(answer?.difference) : null, estimateRank: scored ? numeric(answer?.rank) : null,
      submittedAt: date(answer?.submittedAt),
    };
  }));
  detailRows.sort((a, b) => a.team.localeCompare(b.team, 'en') || a.name.localeCompare(b.name, 'en') || a.playerId.localeCompare(b.playerId) || a.questionNumber - b.questionNumber);
  addTable(workbook, 'Answers', [
    ['team', 'Team', 28], ['name', 'Player', 26], ['questionNumber', 'Question no.', 15],
    ['question', 'Question', 60], ['type', 'Type', 20], ['answer', 'Answer', 40], ['option', 'Option number', 18],
    ['solution', 'Correct answer', 40], ['unit', 'Unit', 16], ['status', 'Status', 22], ['correct', 'Correct?', 14],
    ['points', 'Points', 12, '0'], ['review', 'Manual review', 22], ['difference', 'Absolute difference', 22],
    ['estimateRank', 'Estimate / final rank', 22], ['submittedAt', 'Submitted at (UTC)', 25, timestampFormat],
    ['playerId', 'Player ID', 40], ['questionId', 'Question ID', 16],
  ], detailRows, 3);

  addTable(workbook, 'Questions', [
    ['position', 'Question no.', 15], ['id', 'Question ID', 16], ['typeLabel', 'Type', 20],
    ['prompt', 'Question', 65], ['optionsLabel', 'Answer options', 50], ['solution', 'Correct answer', 40],
    ['accepted', 'Accepted text alternatives', 50], ['unit', 'Unit', 16], ['durationSeconds', 'Time limit (seconds)', 22],
    ['status', 'Status', 22], ['submissions', 'Submitted answers', 22], ['explanation', 'Explanation', 70],
  ], questions.map(q => ({
    ...q, typeLabel: questionTypeLabel(q.type), solution: answerLabel(q, q.correctAnswer),
    optionsLabel: (q.options || []).map((option, index) => `${index + 1}. ${option}`).join('\n'),
    accepted: (q.acceptedAnswers || []).join('\n'),
    status: q.revealed ? 'Revealed' : q.position <= data.questionNumber ? 'Awaiting reveal' : 'Not asked',
    submissions: data.answers.filter(a => a.questionId === q.id).length,
  })), 1);
  return workbook;
}

export function resultsFilename(data) {
  const time = date(data.exportedAt).toISOString().replace(/[:.]/g, '-');
  return `OPS-PXP-Quiz-Results-${time}.xlsx`;
}
