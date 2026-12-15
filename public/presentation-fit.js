// Fit the complete question to its frame, including revealed explanations and
// estimates. Measure after rendering so imported questions and font changes
// receive the same treatment as the built-in question bank.
export function fitPresentation(root) {
  const stage = root.querySelector('.question-stage');
  if (!stage) return;
  const groups = [...stage.querySelectorAll('[data-estimate-pages], [data-explanation-pages]')].map(list => ({
    list, pages: [...list.children], hidden: [...list.children].map(page => page.hidden),
  }));
  const apply = scale => stage.style.setProperty('--question-scale', String(scale));
  const fits = () => {
    // Fit the tallest page in each group, so automatic page changes never
    // require scrolling or make the question text jump between font sizes.
    for (const { list, pages } of groups) {
      let tallest = 0, height = -1;
      pages.forEach((page, index) => {
        pages.forEach((item, i) => { item.hidden = i !== index; });
        const candidate = list.getBoundingClientRect().height;
        if (candidate > height) { tallest = index; height = candidate; }
      });
      pages.forEach((page, index) => { page.hidden = index !== tallest; });
    }
    const bounds = stage.getBoundingClientRect();
    const padding = parseFloat(getComputedStyle(stage).paddingBottom);
    return stage.scrollHeight <= stage.clientHeight + 1
      && stage.scrollWidth <= stage.clientWidth + 1
      && [...stage.children].every(child => child.getBoundingClientRect().bottom <= bounds.bottom - padding + 1);
  };
  try {
    apply(1);
    if (fits()) return;
    let lower = 0.1, upper = 1;
    for (let step = 0; step < 10; step++) {
      const scale = (lower + upper) / 2;
      apply(scale);
      if (fits()) lower = scale;
      else upper = scale;
    }
    apply(lower);
  } finally {
    for (const { pages, hidden } of groups) pages.forEach((page, index) => { page.hidden = hidden[index]; });
  }
}
