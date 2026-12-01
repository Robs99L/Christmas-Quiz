import { Workbook } from './vendor/excel.js';
import { createResultsWorkbook, resultsFilename } from './export-workbook.js';

export async function downloadResults(data) {
  const workbook = createResultsWorkbook(data, Workbook);
  const buffer = await workbook.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = resultsFilename(data);
  document.body.append(link);
  try { link.click(); }
  finally { link.remove(); setTimeout(() => URL.revokeObjectURL(url), 60_000); }
}
