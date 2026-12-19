// Offline transport for the isolated extension and relay tests.
export async function simulated(url, init) {
  const body = JSON.parse(init.body);
  const luna = url.endsWith('/responses');
  const { fields } = JSON.parse(luna ? body.input[0].content : body.input);
  const pick = (label) =>
    /CDL/.test(label)
      ? 'driver.cdl'
      : /team driving/i.test(label)
        ? 'operations.team-driving'
        : /hazardous material/i.test(label)
          ? 'operations.hazmat'
          : 'none';
  const entries = Object.entries(fields).map(([name, field]) => [name, pick(field.label)]);
  const reply = (data) =>
    Response.json({ model: body.model, usage: { input_tokens: 400, output_tokens: 10 }, ...data });
  if (luna)
    return reply({
      status: 'completed',
      output: [
        {
          type: 'message',
          role: 'assistant',
          content: [{ type: 'output_text', text: JSON.stringify(Object.fromEntries(entries)) }],
        },
      ],
    });
  if (url.includes('googleapis.com')) {
    const answers = {};
    for (const [name, choice] of entries) {
      const ids = Object.keys(body.questions[name].criteria);
      const confidence = 0.76;
      answers[name] = {
        type: 'choice',
        choice,
        confidence,
        probabilities: Object.fromEntries(
          ids.map((id) => [id, id === choice ? confidence : (1 - confidence) / (ids.length - 1)]),
        ),
      };
    }
    return reply({ answers, usage: { total_input_tokens: 200, total_output_tokens: 0 } });
  }
  return reply({
    answers: entries.map(([name, choice]) => ({ name, type: 'choice', choice, confidence: 0.94 })),
  });
}
