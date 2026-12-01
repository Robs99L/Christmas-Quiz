export function normalizeText(value) {
  return String(value).normalize('NFKC').trim().toLocaleLowerCase('en-GB').replace(/\s+/g, ' ');
}

// Competition ranking: equal distances share a rank; subsequent ranks skip
// occupied positions (1, 1, 3). Ties at rank 5 may award more than five people.
export function rankEstimates(answers, target) {
  const rows = answers.map(a => ({ ...a, difference: Math.abs(a.value - target) }))
    .sort((a, b) => a.difference - b.difference || a.playerId.localeCompare(b.playerId));
  let rank = 0;
  return rows.map((row, index) => {
    if (index === 0 || row.difference !== rows[index - 1].difference) rank = index + 1;
    return { ...row, rank, points: Math.max(0, 6 - rank) };
  });
}

export function scoreQuestion(question, answers) {
  if (question.type === 'tiebreaker') return rankEstimates(answers, question.correctAnswer).map(a => ({ ...a, points: 0 }));
  if (question.type === 'number') return rankEstimates(answers, question.correctAnswer);
  return answers.map(answer => {
    const correct = question.type === 'multiple-choice'
      ? answer.value === question.correctAnswer
      : (typeof answer.override === 'boolean' ? answer.override : [question.correctAnswer, ...(question.acceptedAnswers || [])].some(v => normalizeText(v) === normalizeText(answer.value)));
    return { ...answer, correct, points: correct ? (question.type === 'text' ? 5 : 3) : 0 };
  });
}

export function createRanking(players, scores, teams) {
  const playerRows = players.map(p => ({ id: p.id, name: p.name, team: p.team, points: scores[p.id] || 0 }))
    .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name, 'en'));
  let rank = 0;
  playerRows.forEach((p, i) => { if (i === 0 || p.points !== playerRows[i - 1].points) rank = i + 1; p.rank = rank; });
  const teamRows = teams.map(name => {
    const members = playerRows.filter(p => p.team === name);
    const total = members.reduce((sum, p) => sum + p.points, 0);
    return { name, count: members.length, total, average: members.length ? total / members.length : 0 };
  }).sort((a, b) => (b.average - a.average) || teams.indexOf(a.name) - teams.indexOf(b.name));
  teamRows.forEach((t, i) => { if (i === 0 || t.average !== teamRows[i - 1].average) rank = i + 1; t.rank = rank; });
  return { players: playerRows, teams: teamRows };
}
