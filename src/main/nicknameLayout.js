// Also runs inside CardConjurer. Keep this function independent of Node APIs.
function syncNicknameLayout(text) {
  const title = text?.title;
  const nickname = text?.nickname;
  if (!title || typeof nickname?.text !== 'string') return;

  const hasNickname = nickname.text.trim() !== '';
  if (hasNickname) {
    if (!nickname.cfPendingNickname) return;
  } else {
    // Add Nickname moves the frame's original title box to the nickname slot.
    // Match its generated subtitle style, even if the user moved its bounds.
    if (nickname.cfPendingNickname || title.font !== 'mplantini' ||
        title.align !== 'center' || title.size !== 0.0229) return;
  }

  text.title = { ...nickname, name: title.name, text: title.text };
  delete text.title.cfPendingNickname;
  text.nickname = { ...title, name: nickname.name, text: nickname.text };
  if (!hasNickname) text.nickname.cfPendingNickname = true;
}

module.exports = { syncNicknameLayout };
