(function () {
  "use strict";

  const DATA = window.STUDY_DATA;
  const STORAGE_KEY = "gdqpan_hp2_state_v1";

  // Persistent state
  let appState = loadState();

  // Runtime state for Practice view
  let practiceState = {
    mode: "list", // "list" | "card"
    lesson: "all",
    source: "all",
    status: "all",
    search: "",
    revealAll: false,
    cardIndex: 0,
  };

  // Runtime state for Active Exam
  let activeExam = null;
  let examTimerInterval = null;

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          theme: parsed.theme || "light",
          practiceAnswers: parsed.practiceAnswers || {}, // { [qId]: "A"|"B"|"C"|"D" }
          starred: parsed.starred || {}, // { [qId]: true }
          wrongBank: parsed.wrongBank || {}, // { [qId]: true }
          essayDrafts: parsed.essayDrafts || {}, // { [essayId]: "..." }
          examHistory: parsed.examHistory || [],
        };
      }
    } catch (e) {
      console.warn("Could not read localStorage:", e);
    }
    return {
      theme: "light",
      practiceAnswers: {},
      starred: {},
      wrongBank: {},
      essayDrafts: {},
      examHistory: [],
    };
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(appState));
    } catch (e) {
      console.warn("Could not save localStorage:", e);
    }
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatEssayBulletHtml(text) {
    // Bold short lead-in label before ':' (e.g., "Kinh tế (mũi nhọn):", "Một là:") for quick visual scanning
    const colonIdx = text.indexOf(":");
    if (colonIdx > 0 && colonIdx <= 42) {
      const head = escapeHtml(text.slice(0, colonIdx + 1));
      const rest = escapeHtml(text.slice(colonIdx + 1));
      return `<strong>${head}</strong>${rest}`;
    }
    return escapeHtml(text);
  }

  function renderEssaySectionContentHtml(sec) {
    if (sec.groups && sec.groups.length) {
      return sec.groups
        .map(
          (g) => `
          <div class="essay-subgroup">
            <div class="essay-sub-title">${escapeHtml(g.sub)}</div>
            <ul>
              ${g.items.map((it) => `<li>${formatEssayBulletHtml(it)}</li>`).join("")}
            </ul>
          </div>
        `
        )
        .join("");
    }
    const items = sec.items || [];
    return `<ul>${items.map((it) => `<li>${formatEssayBulletHtml(it)}</li>`).join("")}</ul>`;
  }

  function shuffleArray(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function formatTime(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  // ==================== THEME & NAVIGATION ====================
  function applyTheme(theme) {
    appState.theme = theme;
    document.documentElement.setAttribute("data-theme", theme);
    const icon = document.getElementById("themeIcon");
    if (icon) icon.textContent = theme === "dark" ? "☀️" : "🌙";
    saveState();
  }

  let currentViewName = "dashboard";

  function syncHeaderFocusMode(viewName) {
    if (viewName) currentViewName = viewName;
    const inExam = Boolean(activeExam);
    const inStudy = currentViewName === "practice" || currentViewName === "essays";
    const hideTopbar = inExam || inStudy;

    document.body.classList.toggle("hide-topbar", hideTopbar);
    document.body.classList.toggle("in-active-exam", inExam);

    const pop = document.getElementById("quickNavPopover");
    if (pop) pop.classList.add("hidden");
  }

  function switchView(viewName) {
    currentViewName = viewName;
    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === viewName);
    });
    document.querySelectorAll(".view-section").forEach((sec) => {
      sec.classList.toggle("active", sec.id === `view-${viewName}`);
    });
    if (viewName === "dashboard") renderDashboard();
    if (viewName === "exam" && !activeExam) renderExamSetup();
    if (viewName === "practice") renderPracticeView();
    if (viewName === "essays") renderEssaysStudy();
    syncHeaderFocusMode(viewName);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // ==================== DASHBOARD ====================
  function resetLessonProgress(lessonIdx) {
    const lIdx = Number(lessonIdx);
    const les = DATA.lessons.find((l) => l.lesson_index === lIdx);
    const lesQs = DATA.mcqs.filter((q) => q.lesson_index === lIdx);
    const doneQs = lesQs.filter((q) => appState.practiceAnswers[q.id]);
    if (doneQs.length === 0) {
      alert(`Bài ${lIdx} hiện chưa có câu nào đã làm.`);
      return;
    }
    const lesLabel = les ? `Bài ${lIdx} (${les.title})` : `Bài ${lIdx}`;
    if (
      !confirm(
        `Bạn có chắc muốn reset quá trình làm bài của ${lesLabel}?\n(${doneQs.length}/${lesQs.length} câu đã chọn sẽ được xóa để làm lại từ đầu)`
      )
    ) {
      return;
    }
    lesQs.forEach((q) => {
      delete appState.practiceAnswers[q.id];
      delete appState.wrongBank[q.id];
    });
    if (Number(practiceState.lesson) === lIdx) {
      practiceState.cardIndex = 0;
    }
    saveState();
    if (currentViewName === "dashboard") renderDashboard();
    if (currentViewName === "practice") renderPracticeView();
    updateCustomAvailableCount();
  }

  function renderDashboard() {
    const totalMcqs = DATA.mcqs.length;
    const answeredIds = Object.keys(appState.practiceAnswers);
    let correctCount = 0;
    answeredIds.forEach((id) => {
      const q = DATA.mcqs.find((m) => m.id === id);
      if (q && appState.practiceAnswers[id] === q.answer) correctCount++;
    });
    const wrongCount = Object.keys(appState.wrongBank).length;
    const accuracy = answeredIds.length > 0 ? Math.round((correctCount / answeredIds.length) * 100) : 0;

    const statsEl = document.getElementById("dashboardStats");
    statsEl.innerHTML = `
      <div class="hero-stat-box">
        <div class="hero-stat-num">${answeredIds.length} / ${totalMcqs}</div>
        <div class="hero-stat-lbl">Câu trắc nghiệm đã ôn</div>
      </div>
      <div class="hero-stat-box">
        <div class="hero-stat-num">${accuracy}%</div>
        <div class="hero-stat-lbl">Tỷ lệ trả lời đúng</div>
      </div>
      <div class="hero-stat-box">
        <div class="hero-stat-num">${wrongCount} câu</div>
        <div class="hero-stat-lbl">Câu sai cần lưu ý</div>
      </div>
      <div class="hero-stat-box">
        <div class="hero-stat-num">${appState.examHistory.length} đề</div>
        <div class="hero-stat-lbl">Đề thi thử đã hoàn thành</div>
      </div>
    `;

    const gridEl = document.getElementById("dashboardLessonsGrid");
    gridEl.innerHTML = DATA.lessons
      .map((les) => {
        const lesQs = DATA.mcqs.filter((q) => q.lesson_index === les.lesson_index);
        const doneCount = lesQs.filter((q) => appState.practiceAnswers[q.id]).length;
        const rightCount = lesQs.filter((q) => appState.practiceAnswers[q.id] === q.answer).length;
        const pct = Math.round((doneCount / lesQs.length) * 100);
        const hasEssay = DATA.essays.some((e) => e.lesson_index === les.lesson_index);

        return `
        <div class="lesson-card">
          <div>
            <div class="lesson-card-top">
              <span class="lesson-tag">Bài ${les.lesson_index}</span>
              <span class="lesson-meta-text">${les.original_count} câu gốc + ${les.extra_count} mở rộng ${hasEssay ? "• Có tự luận" : ""}</span>
            </div>
            <h3>${escapeHtml(les.title)}</h3>
          </div>
          <div>
            <div class="progress-bar-wrap">
              <div class="progress-bar-labels">
                <span>Đã làm: <strong>${doneCount}/${lesQs.length}</strong></span>
                <span>Đúng: <strong>${rightCount}</strong> (${pct}%)</span>
              </div>
              <div class="progress-track">
                <div class="progress-fill" style="width: ${pct}%"></div>
              </div>
            </div>
            <div class="lesson-card-actions" style="margin-top: 12px;">
              <button class="btn btn-outline btn-sm" style="flex:1" data-jump-lesson="${les.lesson_index}">
                ⚡ Ôn bài ${les.lesson_index}
              </button>
              <button class="btn btn-ghost btn-sm" data-quick-quiz-lesson="${les.lesson_index}" title="Thi nhanh 20 câu bài này">
                📝 Đề 20 câu
              </button>
              <button
                class="btn btn-reset-lesson btn-sm"
                data-reset-lesson="${les.lesson_index}"
                ${doneCount === 0 ? "disabled" : ""}
                title="${doneCount > 0 ? `Reset ${doneCount} câu đã làm ở Bài ${les.lesson_index}` : `Bài ${les.lesson_index} chưa có câu nào đã làm`}"
              >
                ↺ Reset
              </button>
            </div>
          </div>
        </div>
      `;
      })
      .join("");
  }

  // ==================== EXAM GENERATOR & RUNNER ====================
  function getCustomExamEligiblePool() {
    const poolType = document.getElementById("customExamPool").value;
    const checkedLessons = Array.from(document.querySelectorAll(".custom-lesson-chk:checked")).map((el) =>
      Number(el.value)
    );
    return DATA.mcqs.filter((q) => {
      if (!checkedLessons.includes(q.lesson_index)) return false;
      if (poolType === "goc" && q.source !== "goc") return false;
      if (poolType === "mo_rong" && q.source !== "mo_rong") return false;
      if (poolType === "wrong" && !appState.wrongBank[q.id]) return false;
      return true;
    });
  }

  function updateCustomAvailableCount() {
    const pool = getCustomExamEligiblePool();
    const hint = document.getElementById("customAvailableHint");
    const input = document.getElementById("customExamCount");
    if (hint) {
      hint.textContent = `Khả dụng: ${pool.length} câu`;
      hint.style.color = pool.length > 0 ? "var(--success)" : "var(--danger)";
    }
    if (input) {
      input.max = Math.max(1, pool.length);
      if (pool.length > 0) {
        const curVal = parseInt(input.value, 10);
        if (isNaN(curVal) || curVal < 1) {
          input.value = Math.min(25, pool.length);
        } else if (curVal > pool.length) {
          input.value = pool.length;
        }
      }
    }
  }

  function ensureCustomLessonCheckboxes() {
    const chkWrap = document.getElementById("customLessonCheckboxes");
    if (chkWrap && !chkWrap.querySelector(".custom-lesson-chk")) {
      chkWrap.innerHTML = DATA.lessons
        .map(
          (l) => `
        <label class="lesson-chk-item">
          <input type="checkbox" class="custom-lesson-chk" value="${l.lesson_index}" checked />
          <span>Bài ${l.lesson_index} (${l.total_count})</span>
        </label>
      `
        )
        .join("");
      chkWrap.addEventListener("change", updateCustomAvailableCount);
    }
  }

  function renderExamSetup() {
    document.getElementById("examSetupPanel").classList.remove("hidden");
    document.getElementById("examActivePanel").classList.add("hidden");

    syncHeaderFocusMode("exam");
    ensureCustomLessonCheckboxes();
    updateCustomAvailableCount();
    renderExamHistory();
  }

  function renderExamHistory() {
    const card = document.getElementById("examHistoryCard");
    const body = document.getElementById("examHistoryBody");
    if (!appState.examHistory.length) {
      body.innerHTML = `<p class="text-muted">Chưa có đề thi thử nào được nộp. Hãy chọn một chế độ phía trên để bắt đầu!</p>`;
      return;
    }
    card.classList.remove("hidden");
    const rows = appState.examHistory
      .slice()
      .reverse()
      .slice(0, 10)
      .map(
        (h) => `
      <tr>
        <td><strong>${escapeHtml(h.title)}</strong></td>
        <td>${escapeHtml(h.scoreText)}</td>
        <td>${escapeHtml(h.durationText)}</td>
        <td class="text-muted">${escapeHtml(h.dateText)}</td>
      </tr>
    `
      )
      .join("");
    body.innerHTML = `
      <div style="overflow-x:auto">
        <table class="history-table">
          <thead>
            <tr>
              <th>Loại đề thi</th>
              <th>Kết quả</th>
              <th>Thời gian làm</th>
              <th>Thời điểm nộp</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `;
  }

  function buildExamQuestionItem(q, shuffleOpts) {
    const letters = ["A", "B", "C", "D"];
    const sourceEntries = letters.map((k) => ({ origKey: k, text: q.options[k] }));
    const ordered = shuffleOpts ? shuffleArray(sourceEntries) : sourceEntries;

    const displayOptions = {};
    let correctDisplayLetter = "A";
    ordered.forEach((entry, idx) => {
      const dispLetter = letters[idx];
      displayOptions[dispLetter] = entry.text;
      if (entry.origKey === q.answer) {
        correctDisplayLetter = dispLetter;
      }
    });

    return {
      id: q.id,
      lesson_index: q.lesson_index,
      source: q.source,
      stem: q.stem,
      options: displayOptions,
      correctLetter: correctDisplayLetter,
      explanation: q.explanation,
      ref: q.ref || "",
    };
  }

  // Pick 25 MCQs balanced across all 7 lessons (3-4 per lesson)
  function pickBalanced25(poolMode) {
    let candidates = DATA.mcqs.filter((q) => {
      if (poolMode === "goc") return q.source === "goc";
      if (poolMode === "mo_rong") return q.source === "mo_rong";
      return true;
    });

    const chosen = [];
    const chosenIds = new Set();
    // Base 3 questions from each of the 7 lessons = 21 questions
    DATA.lessons.forEach((les) => {
      const lesPool = shuffleArray(candidates.filter((q) => q.lesson_index === les.lesson_index));
      lesPool.slice(0, 3).forEach((q) => {
        chosen.push(q);
        chosenIds.add(q.id);
      });
    });

    // Remaining 4 questions from shuffled lessons so 4 distinct lessons get 4 questions (3*3 + 4*4 = 25)
    const extraLessons = shuffleArray(DATA.lessons.map((l) => l.lesson_index)).slice(0, 4);
    extraLessons.forEach((lIdx) => {
      const rem = shuffleArray(candidates.filter((q) => q.lesson_index === lIdx && !chosenIds.has(q.id)));
      if (rem[0]) {
        chosen.push(rem[0]);
        chosenIds.add(rem[0].id);
      }
    });

    // Fallback if still < 25
    if (chosen.length < 25) {
      const leftover = shuffleArray(candidates.filter((q) => !chosenIds.has(q.id)));
      while (chosen.length < 25 && leftover.length) {
        chosen.push(leftover.pop());
      }
    }

    // Order cleanly by lesson or shuffle overall exam order
    return shuffleArray(chosen);
  }

  function startFullExam() {
    const poolMode = document.getElementById("fullExamPool").value;
    const essayPick = document.getElementById("fullExamEssayPick").value;
    const timerMins = Number(document.getElementById("fullExamTimer").value);
    const shuffleOpts = document.getElementById("fullExamShuffleOpts").checked;

    const rawMcqs = pickBalanced25(poolMode);
    const essayObj =
      essayPick === "random"
        ? DATA.essays[Math.floor(Math.random() * DATA.essays.length)]
        : DATA.essays.find((e) => e.id === essayPick) || DATA.essays[0];

    launchExamSession({
      type: "full",
      title: "Đề hoàn chỉnh (25 TN + 1 Tự luận)",
      questions: rawMcqs.map((q) => buildExamQuestionItem(q, shuffleOpts)),
      essay: essayObj,
      durationSeconds: timerMins * 60,
    });
  }

  function startCustomExam(overrideQuestions, overrideTitle, overrideMins) {
    if (overrideQuestions) {
      launchExamSession({
        type: "custom",
        title: overrideTitle || `Đề tùy chọn (${overrideQuestions.length} câu TN)`,
        questions: overrideQuestions.map((q) => buildExamQuestionItem(q, true)),
        essay: null,
        durationSeconds: (overrideMins || 0) * 60,
      });
      return;
    }

    const pool = getCustomExamEligiblePool();
    if (pool.length === 0) {
      const poolType = document.getElementById("customExamPool").value;
      const checkedCount = document.querySelectorAll(".custom-lesson-chk:checked").length;
      if (checkedCount === 0) {
        alert("Bạn chưa chọn bài học nào! Vui lòng tích chọn ít nhất 1 bài học (Bài 1 – Bài 7).");
      } else if (poolType === "wrong") {
        alert("Hiện chưa có câu hỏi nào trong danh sách từng làm sai. Hãy chọn nguồn 'Tất cả kho đề (210 câu)' hoặc 'Chỉ sách gốc (140 câu)' nhé!");
      } else {
        alert("Không có câu hỏi nào khớp với bộ lọc hiện tại.");
      }
      return;
    }
    let count = parseInt(document.getElementById("customExamCount").value, 10);
    if (isNaN(count) || count < 1) count = 10;
    if (count > pool.length) count = pool.length;

    const timerMins = Number(document.getElementById("customExamTimer").value);
    const shuffleOpts = document.getElementById("customExamShuffleOpts").checked;
    const selected = shuffleArray(pool).slice(0, count);

    launchExamSession({
      type: "custom",
      title: `Đề trắc nghiệm (${selected.length} câu)`,
      questions: selected.map((q) => buildExamQuestionItem(q, shuffleOpts)),
      essay: null,
      durationSeconds: timerMins * 60,
    });
  }

  function launchExamSession(config) {
    if (examTimerInterval) clearInterval(examTimerInterval);

    activeExam = {
      type: config.type,
      title: config.title,
      questions: config.questions,
      essay: config.essay,
      userAnswers: {}, // index -> "A"|"B"|"C"|"D"
      flagged: {}, // index -> true
      essayText: "",
      rubricChecked: {}, // sectionIdx -> true
      submitted: false,
      reviewFilter: "all", // "all" | "wrong" | "unanswered"
      startedAt: Date.now(),
      elapsedSeconds: 0,
      remainingSeconds: config.durationSeconds,
      hasTimer: config.durationSeconds > 0,
    };

    switchView("exam");
    syncHeaderFocusMode("exam");
    document.getElementById("examSetupPanel").classList.add("hidden");
    document.getElementById("examActivePanel").classList.remove("hidden");
    document.getElementById("examResultSummary").classList.add("hidden");
    document.getElementById("submitExamBtn").classList.remove("hidden");
    const stickyBar = document.querySelector(".exam-sticky-bar");
    if (stickyBar) stickyBar.classList.remove("exam-bar--autohide");

    renderActiveExam();

    if (activeExam.hasTimer) {
      updateExamTimerUI();
      examTimerInterval = setInterval(() => {
        if (!activeExam || activeExam.submitted) return;
        activeExam.remainingSeconds--;
        activeExam.elapsedSeconds++;
        updateExamTimerUI();
        if (activeExam.remainingSeconds <= 0) {
          clearInterval(examTimerInterval);
          alert("Đã hết thời gian làm bài! Hệ thống sẽ tự động chấm điểm đề thi của bạn.");
          submitActiveExam(true);
        }
      }, 1000);
    } else {
      updateExamTimerUI();
      examTimerInterval = setInterval(() => {
        if (!activeExam || activeExam.submitted) return;
        activeExam.elapsedSeconds++;
        updateExamTimerUI();
      }, 1000);
    }
  }

  function updateExamTimerUI() {
    const wrap = document.getElementById("activeExamTimerWrap");
    const disp = document.getElementById("activeExamTimerDisplay");
    if (!activeExam) return;
    if (activeExam.hasTimer) {
      disp.textContent = formatTime(Math.max(0, activeExam.remainingSeconds));
      wrap.classList.toggle("urgent", activeExam.remainingSeconds <= 180 && !activeExam.submitted);
    } else {
      disp.textContent = formatTime(activeExam.elapsedSeconds);
      wrap.classList.remove("urgent");
    }
  }

  function renderActiveExam() {
    if (!activeExam) return;
    const total = activeExam.questions.length;
    const answeredCount = Object.keys(activeExam.userAnswers).length;

    document.getElementById("activeExamTitle").textContent = activeExam.title;
    document.getElementById("activeExamProgress").textContent = `Trắc nghiệm: ${answeredCount} / ${total}${
      activeExam.essay ? " • +1 Tự luận" : ""
    }`;

    // Palette
    const palGrid = document.getElementById("examPaletteGrid");
    palGrid.innerHTML = activeExam.questions
      .map((q, idx) => {
        const chosen = activeExam.userAnswers[idx];
        let cls = "pal-btn";
        if (activeExam.submitted) {
          cls += chosen === q.correctLetter ? " res-correct" : " res-wrong";
        } else {
          if (chosen) cls += " answered";
          if (activeExam.flagged[idx]) cls += " flagged";
        }
        return `<button type="button" class="${cls}" data-jump-q="${idx}">${idx + 1}</button>`;
      })
      .join("");

    const essayJumpWrap = document.getElementById("examPaletteEssayBtnWrap");
    essayJumpWrap.classList.toggle("hidden", !activeExam.essay);

    // Questions list
    const qContainer = document.getElementById("examQuestionsContainer");
    qContainer.innerHTML = activeExam.questions
      .map((q, idx) => {
        const chosen = activeExam.userAnswers[idx];
        const isCorrect = chosen === q.correctLetter;

        if (activeExam.submitted) {
          if (activeExam.reviewFilter === "wrong" && isCorrect) return "";
          if (activeExam.reviewFilter === "unanswered" && chosen) return "";
        }

        const srcClass = q.source === "goc" ? "q-src-badge q-src-goc" : "q-src-badge q-src-morong";
        const srcLabel = q.source === "goc" ? "Sách gốc" : "Mở rộng";

        const optsHtml = ["A", "B", "C", "D"]
          .map((letter) => {
            let btnCls = "opt-btn";
            let statusTag = "";
            if (!activeExam.submitted) {
              if (chosen === letter) btnCls += " selected";
            } else {
              if (letter === q.correctLetter) {
                btnCls += " is-correct";
                statusTag = `<span class="opt-status-tag">✓ Đáp án đúng</span>`;
              } else if (chosen === letter && chosen !== q.correctLetter) {
                btnCls += " is-wrong";
                statusTag = `<span class="opt-status-tag">✗ Bạn chọn</span>`;
              }
            }
            return `
              <button type="button" class="${btnCls}" data-exam-q="${idx}" data-exam-opt="${letter}" ${
              activeExam.submitted ? "disabled" : ""
            }>
                <span class="opt-letter">${letter}</span>
                <span class="opt-content">${escapeHtml(q.options[letter])}</span>
                ${statusTag}
              </button>
            `;
          })
          .join("");

        let explHtml = "";
        if (activeExam.submitted) {
          const verdictText = isCorrect
            ? `✅ Chính xác! Đáp án đúng: ${q.correctLetter}`
            : chosen
            ? `❌ Chưa đúng (Bạn chọn ${chosen}) • Đáp án đúng: ${q.correctLetter}`
            : `⚠️ Chưa trả lời • Đáp án đúng: ${q.correctLetter}`;
          const wrongCls = isCorrect ? "" : " expl-wrong";
          const refHtml = q.ref ? `<span class="q-expl-ref">📖 ${escapeHtml(q.ref)}</span>` : "";
          explHtml = `
            <div class="q-explanation${wrongCls}">
              <div class="q-expl-header">
                <span class="q-expl-verdict">${verdictText}</span>
                ${refHtml}
              </div>
              <div class="q-expl-body"><strong>💡 Giải thích:</strong> ${escapeHtml(q.explanation)}</div>
            </div>
          `;
        }

        return `
          <div class="q-card" id="exam-qcard-${idx}">
            <div class="q-card-head">
              <div class="q-badges">
                <span class="q-num-badge">Câu ${idx + 1}</span>
                <span class="q-lesson-badge">Bài ${q.lesson_index}</span>
                <span class="${srcClass}">${srcLabel}</span>
              </div>
              <div class="q-action-btns">
                ${
                  !activeExam.submitted
                    ? `<button type="button" class="mini-icon-btn ${
                        activeExam.flagged[idx] ? "active" : ""
                      }" data-exam-flag="${idx}">🚩 ${activeExam.flagged[idx] ? "Đã đánh dấu" : "Xem lại"}</button>`
                    : ""
                }
              </div>
            </div>
            <div class="q-stem">${escapeHtml(q.stem)}</div>
            <div class="q-options">${optsHtml}</div>
            ${explHtml}
          </div>
        `;
      })
      .join("");

    // Essay part (if full exam)
    const essayContainer = document.getElementById("examEssayContainer");
    if (!activeExam.essay) {
      essayContainer.classList.add("hidden");
      essayContainer.innerHTML = "";
    } else {
      essayContainer.classList.remove("hidden");
      const es = activeExam.essay;
      const wordCount = activeExam.essayText.trim() ? activeExam.essayText.trim().split(/\s+/).length : 0;

      let rubricHtml = "";
      if (activeExam.submitted) {
        const secsHtml = es.sections
          .map((sec, sIdx) => {
            const checked = activeExam.rubricChecked[sIdx] ? "checked" : "";
            return `
              <div class="rubric-section">
                <label class="self-grade-check">
                  <input type="checkbox" data-rubric-idx="${sIdx}" ${checked} />
                  <span>Tôi đã trình bày đủ ý mục này</span>
                </label>
                <h5>${escapeHtml(sec.heading)}</h5>
                ${renderEssaySectionContentHtml(sec)}
              </div>
            `;
          })
          .join("");

        rubricHtml = `
          <div class="rubric-box">
            <h4 style="margin:0 0 6px 0; color: var(--success-text);">✅ Dàn ý &amp; Gợi ý trả lời chuẩn (Đối chiếu &amp; Tự chấm ý chính)</h4>
            <p class="text-muted" style="font-size:0.86rem;">Tích chọn các mục bạn đã làm tốt để cập nhật điểm tổng kết dự kiến (Phần Tự luận tối đa 2.5 điểm trong thang 10 kết hợp):</p>
            ${secsHtml}
          </div>
        `;
      }

      essayContainer.innerHTML = `
        <div class="card essay-exam-box" id="exam-essay-section">
          <div class="q-card-head">
            <div class="q-badges">
              <span class="q-num-badge">PHẦN II: CÂU HỎI TỰ LUẬN (1 câu)</span>
              <span class="q-lesson-badge">Bài ${es.lesson_index} • ${escapeHtml(es.tab_title)}</span>
            </div>
            <span class="text-muted" style="font-size:0.82rem;" id="examEssayWordCount">${wordCount} từ</span>
          </div>
          <div class="q-stem">${escapeHtml(es.prompt)}</div>
          <textarea
            id="examEssayTextarea"
            class="essay-textarea"
            placeholder="Nhập dàn ý hoặc bài làm tự luận của bạn tại đây để đối chiếu sau khi nộp bài..."
            ${activeExam.submitted ? "readonly" : ""}
          >${escapeHtml(activeExam.essayText)}</textarea>
          ${rubricHtml}
        </div>
      `;
    }
  }

  function submitActiveExam(forceSubmit) {
    if (!activeExam || activeExam.submitted) return;
    const total = activeExam.questions.length;
    const answered = Object.keys(activeExam.userAnswers).length;
    if (!forceSubmit && answered < total) {
      const ok = confirm(
        `Bạn mới trả lời ${answered}/${total} câu trắc nghiệm. Bạn có chắc chắn muốn nộp bài ngay không?`
      );
      if (!ok) return;
    }

    if (examTimerInterval) clearInterval(examTimerInterval);
    activeExam.submitted = true;
    document.getElementById("submitExamBtn").classList.add("hidden");

    let right = 0;
    const wrongQuestions = [];
    activeExam.questions.forEach((q, idx) => {
      const userChoice = activeExam.userAnswers[idx];
      // Also update global wrongBank for smart practice!
      if (userChoice === q.correctLetter) {
        right++;
      } else {
        appState.wrongBank[q.id] = true;
        const orig = DATA.mcqs.find((m) => m.id === q.id);
        if (orig) wrongQuestions.push(orig);
      }
    });

    const mcqScale10 = ((right / total) * 10).toFixed(2);
    const nowStr = new Date().toLocaleString("vi-VN");
    appState.examHistory.push({
      title: activeExam.title,
      scoreText: `${right}/${total} câu TN (${mcqScale10}/10đ)`,
      durationText: formatTime(activeExam.elapsedSeconds),
      dateText: nowStr,
    });
    saveState();

    renderResultSummaryBox(right, total, wrongQuestions);
    renderActiveExam();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function renderResultSummaryBox(right, total, wrongQuestions) {
    const summaryEl = document.getElementById("examResultSummary");
    summaryEl.classList.remove("hidden");

    const mcq10 = ((right / total) * 10).toFixed(2);
    let combinedTileHtml = "";
    if (activeExam.essay) {
      const totalRubricSecs = activeExam.essay.sections.length;
      const checkedSecs = Object.values(activeExam.rubricChecked).filter(Boolean).length;
      const essayPts = (checkedSecs / totalRubricSecs) * 2.5;
      const mcqPts75 = (right / total) * 7.5;
      const totalCombined = (mcqPts75 + essayPts).toFixed(2);
      combinedTileHtml = `
        <div class="metric-tile">
          <div class="metric-val">${totalCombined} / 10</div>
          <div class="metric-lbl">Điểm kết hợp (7.5 TN + 2.5 TL)</div>
        </div>
      `;
    }

    summaryEl.innerHTML = `
      <div class="card-header-row">
        <h3 style="margin:0">🎉 Kết quả bài thi: ${escapeHtml(activeExam.title)}</h3>
        <span class="text-muted" style="font-size:0.86rem;">Thời gian hoàn thành: <strong>${formatTime(
          activeExam.elapsedSeconds
        )}</strong></span>
      </div>

      <div class="result-metrics">
        <div class="metric-tile">
          <div class="metric-val" style="color: var(--success)">${right} / ${total}</div>
          <div class="metric-lbl">Số câu Trắc nghiệm đúng</div>
        </div>
        <div class="metric-tile">
          <div class="metric-val">${mcq10} / 10</div>
          <div class="metric-lbl">Điểm Trắc nghiệm (Hệ 10)</div>
        </div>
        ${combinedTileHtml}
        <div class="metric-tile">
          <div class="metric-val" style="color: var(--danger)">${total - right}</div>
          <div class="metric-lbl">Câu sai / Chưa trả lời</div>
        </div>
      </div>

      <div style="display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap;">
        <div class="preset-chips">
          <button type="button" class="chip ${activeExam.reviewFilter === "all" ? "active" : ""}" data-rev-filter="all">Tất cả (${total})</button>
          <button type="button" class="chip ${activeExam.reviewFilter === "wrong" ? "active" : ""}" data-rev-filter="wrong">Chỉ câu sai (${total - right})</button>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          ${
            wrongQuestions.length > 0
              ? `<button type="button" class="btn btn-outline btn-sm" id="retryWrongExamBtn">↺ Thi lại ${wrongQuestions.length} câu vừa sai</button>`
              : ""
          }
          <button type="button" class="btn btn-primary btn-sm" id="newExamFromResultBtn">+ Tạo đề mới</button>
        </div>
      </div>
    `;

    const retryBtn = document.getElementById("retryWrongExamBtn");
    if (retryBtn) {
      retryBtn.onclick = () => startCustomExam(wrongQuestions, `Ôn lại ${wrongQuestions.length} câu sai`, 0);
    }
    document.getElementById("newExamFromResultBtn").onclick = () => {
      activeExam = null;
      renderExamSetup();
    };
  }

  // ==================== PRACTICE VIEW (INSTANT FEEDBACK) ====================
  function getFilteredPracticeQuestions() {
    const kw = practiceState.search.trim().toLowerCase();
    return DATA.mcqs.filter((q) => {
      if (practiceState.lesson !== "all" && q.lesson_index !== Number(practiceState.lesson)) return false;
      if (practiceState.source !== "all" && q.source !== practiceState.source) return false;

      const userAns = appState.practiceAnswers[q.id];
      if (practiceState.status === "unanswered" && userAns) return false;
      if (practiceState.status === "wrong" && (!userAns || userAns === q.answer)) return false;
      if (practiceState.status === "correct" && userAns !== q.answer) return false;
      if (practiceState.status === "starred" && !appState.starred[q.id]) return false;

      if (kw) {
        const hay = (
          q.stem +
          " " +
          q.options.A +
          " " +
          q.options.B +
          " " +
          q.options.C +
          " " +
          q.options.D
        ).toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });
  }

  function renderPracticeLessonPills() {
    const wrap = document.getElementById("practiceLessonPills");
    const totalDone = Object.keys(appState.practiceAnswers).length;
    const pills = [
      `<button type="button" class="lesson-pill-btn ${
        practiceState.lesson === "all" ? "active" : ""
      }" data-plesson="all">Tất cả 7 bài (${totalDone}/${DATA.mcqs.length})</button>`,
    ];
    DATA.lessons.forEach((l) => {
      const doneInLes = DATA.mcqs.filter(
        (q) => q.lesson_index === l.lesson_index && appState.practiceAnswers[q.id]
      ).length;
      pills.push(
        `<button type="button" class="lesson-pill-btn ${
          Number(practiceState.lesson) === l.lesson_index ? "active" : ""
        }" data-plesson="${l.lesson_index}">Bài ${l.lesson_index} (${doneInLes}/${l.total_count})</button>`
      );
    });
    wrap.innerHTML = pills.join("");
  }

  function renderPracticeLessonBannerHtml(lessonIdx) {
    const les = DATA.lessons.find((l) => l.lesson_index === Number(lessonIdx));
    if (!les) return "";
    const lesQs = DATA.mcqs.filter((q) => q.lesson_index === les.lesson_index);
    const doneCount = lesQs.filter((q) => appState.practiceAnswers[q.id]).length;
    const rightCount = lesQs.filter((q) => appState.practiceAnswers[q.id] === q.answer).length;
    return `
      <div class="prac-lesson-banner" id="prac-lesson-banner-${les.lesson_index}">
        <div class="prac-lesson-info">
          <h4 class="prac-lesson-title">Bài ${les.lesson_index}: ${escapeHtml(les.title)}</h4>
          <div class="prac-lesson-stats">
            Tiến độ bài ${les.lesson_index}: <strong>${doneCount}/${lesQs.length}</strong> câu đã làm • Đúng: <strong style="color:var(--success)">${rightCount}</strong> câu
          </div>
        </div>
        <button
          type="button"
          class="btn btn-reset-lesson btn-sm"
          data-reset-lesson="${les.lesson_index}"
          ${doneCount === 0 ? "disabled" : ""}
        >
          ↺ Reset Bài ${les.lesson_index}
        </button>
      </div>
    `;
  }

  function renderSinglePracticeCardHtml(q, displayIdx, totalLen) {
    const userAns = appState.practiceAnswers[q.id];
    const showEvaluated = Boolean(userAns) || practiceState.revealAll;
    const isStarred = Boolean(appState.starred[q.id]);
    const srcClass = q.source === "goc" ? "q-src-badge q-src-goc" : "q-src-badge q-src-morong";
    const srcLabel = q.source === "goc" ? "Sách gốc" : "Mở rộng";

    const optsHtml = ["A", "B", "C", "D"]
      .map((letter) => {
        let cls = "opt-btn";
        let tag = "";
        if (showEvaluated) {
          if (letter === q.answer) {
            cls += " is-correct";
            tag = `<span class="opt-status-tag">✓ Đáp án đúng</span>`;
          } else if (userAns === letter && userAns !== q.answer) {
            cls += " is-wrong";
            tag = `<span class="opt-status-tag">✗ Chưa đúng</span>`;
          }
        }
        return `
          <button type="button" class="${cls}" data-prac-qid="${q.id}" data-prac-opt="${letter}">
            <span class="opt-letter">${letter}</span>
            <span class="opt-content">${escapeHtml(q.options[letter])}</span>
            ${tag}
          </button>
        `;
      })
      .join("");

    let explHtml = "";
    if (showEvaluated) {
      let verdictText = `💡 Đáp án đúng: ${q.answer} — ${escapeHtml(q.options[q.answer])}`;
      let wrongCls = "";
      if (userAns) {
        if (userAns === q.answer) {
          verdictText = `✅ Chính xác! Đáp án đúng là ${q.answer}`;
        } else {
          verdictText = `❌ Chưa đúng (Bạn chọn ${userAns}) • Đáp án đúng là ${q.answer}`;
          wrongCls = " expl-wrong";
        }
      }
      const refHtml = q.ref ? `<span class="q-expl-ref">📖 ${escapeHtml(q.ref)}</span>` : "";
      explHtml = `
        <div class="q-explanation${wrongCls}">
          <div class="q-expl-header">
            <span class="q-expl-verdict">${verdictText}</span>
            ${refHtml}
          </div>
          <div class="q-expl-body"><strong>💡 Giải thích đáp án:</strong> ${escapeHtml(q.explanation)}</div>
        </div>
      `;
    }

    return `
      <div class="q-card" id="prac-card-${q.id}">
        <div class="q-card-head">
          <div class="q-badges">
            <span class="q-num-badge">Bài ${q.lesson_index} • Câu ${q.q_num}</span>
            <span class="${srcClass}">${srcLabel}</span>
            <span class="text-muted" style="font-size:0.78rem;">(#${displayIdx + 1}/${totalLen})</span>
          </div>
          <div class="q-action-btns">
            ${
              userAns
                ? `<button type="button" class="mini-icon-btn" data-prac-clear="${q.id}" title="Xóa lựa chọn câu này">↺ Làm lại</button>`
                : ""
            }
            <button type="button" class="mini-icon-btn ${isStarred ? "active" : ""}" data-prac-star="${q.id}">
              ${isStarred ? "⭐ Đã lưu" : "☆ Lưu câu"}
            </button>
          </div>
        </div>
        <div class="q-stem">${escapeHtml(q.stem)}</div>
        <div class="q-options">${optsHtml}</div>
        ${explHtml}
      </div>
    `;
  }

  function renderPracticeView() {
    renderPracticeLessonPills();
    const list = getFilteredPracticeQuestions();
    const doneInFilter = list.filter((q) => appState.practiceAnswers[q.id]).length;
    const rightInFilter = list.filter((q) => appState.practiceAnswers[q.id] === q.answer).length;

    document.getElementById("practiceFilterSummary").innerHTML = `Hiển thị <strong>${list.length}</strong> câu hỏi • Đã làm: <strong>${doneInFilter}/${list.length}</strong> • Đúng: <strong style="color:var(--success)">${rightInFilter}</strong>`;

    const area = document.getElementById("practiceContentArea");
    if (list.length === 0) {
      area.innerHTML = `<div class="card"><p class="text-muted" style="text-align:center; padding: 20px 0;">Không tìm thấy câu hỏi nào khớp với bộ lọc hiện tại.</p></div>`;
      return;
    }

    if (practiceState.mode === "list") {
      let prevLesson = null;
      const chunks = [];
      list.forEach((q, i) => {
        if (q.lesson_index !== prevLesson) {
          chunks.push(renderPracticeLessonBannerHtml(q.lesson_index));
          prevLesson = q.lesson_index;
        }
        chunks.push(renderSinglePracticeCardHtml(q, i, list.length));
      });
      area.innerHTML = chunks.join("");
    } else {
      if (practiceState.cardIndex >= list.length) practiceState.cardIndex = 0;
      if (practiceState.cardIndex < 0) practiceState.cardIndex = list.length - 1;
      const currentQ = list[practiceState.cardIndex];
      area.innerHTML = `
        ${renderPracticeLessonBannerHtml(currentQ.lesson_index)}
        ${renderSinglePracticeCardHtml(currentQ, practiceState.cardIndex, list.length)}
        <div class="card flashcard-nav">
          <button type="button" class="btn btn-ghost" id="prevCardBtn" ${
            practiceState.cardIndex === 0 ? "disabled" : ""
          }>← Câu trước</button>
          <div class="kbd-hint">
            Câu <strong>${practiceState.cardIndex + 1} / ${list.length}</strong><br/>
            <span>Phím tắt: <strong>A, B, C, D</strong> (hoặc 1–4) chọn đáp án • <strong>← / →</strong> chuyển câu</span>
          </div>
          <button type="button" class="btn btn-primary" id="nextCardBtn" ${
            practiceState.cardIndex === list.length - 1 ? "disabled" : ""
          }>Câu tiếp theo →</button>
        </div>
      `;
      const prevBtn = document.getElementById("prevCardBtn");
      const nextBtn = document.getElementById("nextCardBtn");
      if (prevBtn)
        prevBtn.onclick = () => {
          practiceState.cardIndex--;
          renderPracticeView();
        };
      if (nextBtn)
        nextBtn.onclick = () => {
          practiceState.cardIndex++;
          renderPracticeView();
        };
    }
  }

  // ==================== ESSAYS STUDY VIEW (4 EXACT ESSAYS) ====================
  function renderEssaysStudy() {
    const wrap = document.getElementById("essaysStudyList");
    wrap.innerHTML = DATA.essays
      .map((es) => {
        const savedDraft = appState.essayDrafts[es.id] || "";
        const wcBadge = es.word_count ? `~${es.word_count} chữ • Bố cục 4 phần` : "Bố cục 4 phần";
        const sectionsHtml = es.sections
          .map(
            (sec) => `
              <div class="rubric-section">
                <h5>${escapeHtml(sec.heading)}</h5>
                ${renderEssaySectionContentHtml(sec)}
              </div>
            `
          )
          .join("");

        return `
          <div class="card essay-card">
            <div class="q-badges">
              <span class="q-num-badge">Câu tự luận ${es.num}</span>
              <span class="q-lesson-badge">Bài ${es.lesson_index} • ${escapeHtml(es.tab_title)}</span>
              <span class="q-src-badge q-src-goc">${wcBadge}</span>
            </div>
            <h3>${escapeHtml(es.prompt)}</h3>

            <div class="essay-actions-bar">
              <button type="button" class="btn btn-primary btn-sm" data-toggle-essay-ans="${es.id}">
                📖 Xem / Ẩn Gợi ý trả lời chi tiết
              </button>
              <button type="button" class="btn btn-ghost btn-sm" data-toggle-essay-draft="${es.id}">
                ✍ Mở khung tự nháp dàn ý
              </button>
            </div>

            <div id="essay-draft-wrap-${es.id}" class="${savedDraft ? "" : "hidden"}">
              <textarea
                class="essay-textarea"
                data-essay-draft-input="${es.id}"
                placeholder="Tự gõ nhanh các ý chính bạn nhớ được trước khi mở đáp án gợi ý (tự động lưu)..."
              >${escapeHtml(savedDraft)}</textarea>
            </div>

            <div id="essay-ans-wrap-${es.id}" class="rubric-box hidden">
              <h4 style="margin:0 0 6px 0; color: var(--success-text);">Gợi ý trả lời &amp; Dàn ý ôn tập</h4>
              ${sectionsHtml}
            </div>
          </div>
        `;
      })
      .join("");
  }

  // ==================== EVENT BINDINGS ====================
  function initEvents() {
    // Nav
    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });
    document.getElementById("brandHome").addEventListener("click", () => switchView("dashboard"));

    // Theme
    document.getElementById("themeToggle").addEventListener("click", () => {
      applyTheme(appState.theme === "dark" ? "light" : "dark");
    });

    // Dashboard buttons
    document.getElementById("quickFullExamBtn").addEventListener("click", () => {
      switchView("exam");
      startFullExam();
    });
    document.getElementById("quickPracticeBtn").addEventListener("click", () => {
      switchView("practice");
    });
    document.getElementById("resetProgressBtn").addEventListener("click", () => {
      if (confirm("Bạn có chắc muốn đặt lại toàn bộ tiến độ làm bài Ôn tập trắc nghiệm không?")) {
        appState.practiceAnswers = {};
        appState.wrongBank = {};
        saveState();
        renderDashboard();
      }
    });

    document.getElementById("dashboardLessonsGrid").addEventListener("click", (e) => {
      const jumpBtn = e.target.closest("[data-jump-lesson]");
      if (jumpBtn) {
        practiceState.lesson = Number(jumpBtn.dataset.jumpLesson);
        practiceState.status = "all";
        switchView("practice");
        return;
      }
      const quizBtn = e.target.closest("[data-quick-quiz-lesson]");
      if (quizBtn) {
        const lIdx = Number(quizBtn.dataset.quickQuizLesson);
        const pool = shuffleArray(DATA.mcqs.filter((q) => q.lesson_index === lIdx)).slice(0, 20);
        startCustomExam(pool, `Đề luyện Bài ${lIdx} (${pool.length} câu)`, 20);
      }
    });

    // Exam setup controls
    document.getElementById("countPresetChips").addEventListener("click", (e) => {
      const chip = e.target.closest("[data-count]");
      if (!chip) return;
      document.querySelectorAll("#countPresetChips .chip").forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      const pool = getCustomExamEligiblePool();
      const target = Math.min(Number(chip.dataset.count), Math.max(1, pool.length));
      document.getElementById("customExamCount").value = target;
    });

    document.getElementById("customExamPool").addEventListener("change", updateCustomAvailableCount);
    document.getElementById("customLessonCheckboxes").addEventListener("change", updateCustomAvailableCount);

    document.getElementById("selectAllLessonsBtn").addEventListener("click", () => {
      document.querySelectorAll(".custom-lesson-chk").forEach((c) => (c.checked = true));
      updateCustomAvailableCount();
    });
    document.getElementById("clearAllLessonsBtn").addEventListener("click", () => {
      document.querySelectorAll(".custom-lesson-chk").forEach((c) => (c.checked = false));
      updateCustomAvailableCount();
    });

    document.getElementById("startFullExamBtn").addEventListener("click", startFullExam);
    document.getElementById("startCustomExamBtn").addEventListener("click", () => startCustomExam());

    document.getElementById("clearExamHistoryBtn").addEventListener("click", () => {
      if (confirm("Xóa lịch sử các đề thi đã làm?")) {
        appState.examHistory = [];
        saveState();
        renderExamHistory();
      }
    });

    // Active Exam interactions
    document.getElementById("exitExamBtn").addEventListener("click", () => {
      if (activeExam && !activeExam.submitted) {
        if (!confirm("Bài thi chưa nộp. Bạn có muốn thoát về màn hình tạo đề không?")) return;
      }
      if (examTimerInterval) clearInterval(examTimerInterval);
      activeExam = null;
      renderExamSetup();
    });

    document.getElementById("submitExamBtn").addEventListener("click", () => submitActiveExam(false));

    document.getElementById("examActivePanel").addEventListener("click", (e) => {
      if (!activeExam) return;

      const optBtn = e.target.closest("[data-exam-opt]");
      if (optBtn && !activeExam.submitted) {
        const qIdx = Number(optBtn.dataset.examQ);
        activeExam.userAnswers[qIdx] = optBtn.dataset.examOpt;
        renderActiveExam();
        return;
      }

      const flagBtn = e.target.closest("[data-exam-flag]");
      if (flagBtn && !activeExam.submitted) {
        const qIdx = Number(flagBtn.dataset.examFlag);
        activeExam.flagged[qIdx] = !activeExam.flagged[qIdx];
        renderActiveExam();
        return;
      }

      const jumpBtn = e.target.closest("[data-jump-q]");
      if (jumpBtn) {
        const qIdx = Number(jumpBtn.dataset.jumpQ);
        const card = document.getElementById(`exam-qcard-${qIdx}`);
        if (card) card.scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }

      const revFilterBtn = e.target.closest("[data-rev-filter]");
      if (revFilterBtn && activeExam.submitted) {
        activeExam.reviewFilter = revFilterBtn.dataset.revFilter;
        const right = activeExam.questions.filter((q, i) => activeExam.userAnswers[i] === q.correctLetter).length;
        const wrongQs = activeExam.questions
          .filter((q, i) => activeExam.userAnswers[i] !== q.correctLetter)
          .map((q) => DATA.mcqs.find((m) => m.id === q.id))
          .filter(Boolean);
        renderResultSummaryBox(right, activeExam.questions.length, wrongQs);
        renderActiveExam();
      }
    });

    document.getElementById("examActivePanel").addEventListener("input", (e) => {
      if (!activeExam) return;
      if (e.target.id === "examEssayTextarea") {
        activeExam.essayText = e.target.value;
        const wc = activeExam.essayText.trim() ? activeExam.essayText.trim().split(/\s+/).length : 0;
        const wcEl = document.getElementById("examEssayWordCount");
        if (wcEl) wcEl.textContent = `${wc} từ`;
      }
    });

    document.getElementById("examActivePanel").addEventListener("change", (e) => {
      if (!activeExam || !activeExam.submitted) return;
      if (e.target.dataset.rubricIdx !== undefined) {
        const idx = Number(e.target.dataset.rubricIdx);
        activeExam.rubricChecked[idx] = e.target.checked;
        const right = activeExam.questions.filter((q, i) => activeExam.userAnswers[i] === q.correctLetter).length;
        const wrongQs = activeExam.questions
          .filter((q, i) => activeExam.userAnswers[i] !== q.correctLetter)
          .map((q) => DATA.mcqs.find((m) => m.id === q.id))
          .filter(Boolean);
        renderResultSummaryBox(right, activeExam.questions.length, wrongQs);
      }
    });

    document.getElementById("jumpToEssayBtn").addEventListener("click", () => {
      const sec = document.getElementById("exam-essay-section");
      if (sec) sec.scrollIntoView({ behavior: "smooth", block: "start" });
    });

    // Practice Controls
    document.querySelectorAll("[data-pmode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("[data-pmode]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        practiceState.mode = btn.dataset.pmode;
        practiceState.cardIndex = 0;
        renderPracticeView();
      });
    });

    document.getElementById("practiceLessonPills").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-plesson]");
      if (!btn) return;
      practiceState.lesson = btn.dataset.plesson === "all" ? "all" : Number(btn.dataset.plesson);
      practiceState.cardIndex = 0;
      renderPracticeView();
    });

    document.getElementById("practiceSearchInput").addEventListener("input", (e) => {
      practiceState.search = e.target.value;
      practiceState.cardIndex = 0;
      renderPracticeView();
    });

    document.getElementById("practiceSourceFilter").addEventListener("change", (e) => {
      practiceState.source = e.target.value;
      practiceState.cardIndex = 0;
      renderPracticeView();
    });

    document.getElementById("practiceStatusFilter").addEventListener("change", (e) => {
      practiceState.status = e.target.value;
      practiceState.cardIndex = 0;
      renderPracticeView();
    });

    document.getElementById("revealAllAnswersToggle").addEventListener("change", (e) => {
      practiceState.revealAll = e.target.checked;
      renderPracticeView();
    });

    document.getElementById("resetFilteredPracticeBtn").addEventListener("click", () => {
      const list = getFilteredPracticeQuestions();
      if (!list.length) return;
      if (!confirm(`Xóa lựa chọn đã làm của ${list.length} câu đang hiển thị để tự làm lại?`)) return;
      list.forEach((q) => {
        delete appState.practiceAnswers[q.id];
      });
      saveState();
      renderPracticeView();
    });

    document.getElementById("practiceContentArea").addEventListener("click", (e) => {
      const optBtn = e.target.closest("[data-prac-opt]");
      if (optBtn) {
        const qId = optBtn.dataset.pracQid;
        const chosen = optBtn.dataset.pracOpt;
        const q = DATA.mcqs.find((m) => m.id === qId);
        appState.practiceAnswers[qId] = chosen;
        if (q) {
          if (chosen !== q.answer) appState.wrongBank[qId] = true;
          else delete appState.wrongBank[qId];
        }
        saveState();

        // Re-render smoothly without losing scroll position in list mode
        if (practiceState.mode === "list" && practiceState.status === "all") {
          const list = getFilteredPracticeQuestions();
          const idx = list.findIndex((m) => m.id === qId);
          const cardEl = document.getElementById(`prac-card-${qId}`);
          if (cardEl && idx !== -1) {
            cardEl.outerHTML = renderSinglePracticeCardHtml(q, idx, list.length);
            const bannerEl = document.getElementById(`prac-lesson-banner-${q.lesson_index}`);
            if (bannerEl) {
              bannerEl.outerHTML = renderPracticeLessonBannerHtml(q.lesson_index);
            }
            renderPracticeLessonPills();
            const doneInFilter = list.filter((m) => appState.practiceAnswers[m.id]).length;
            const rightInFilter = list.filter((m) => appState.practiceAnswers[m.id] === m.answer).length;
            document.getElementById(
              "practiceFilterSummary"
            ).innerHTML = `Hiển thị <strong>${list.length}</strong> câu hỏi • Đã làm: <strong>${doneInFilter}/${list.length}</strong> • Đúng: <strong style="color:var(--success)">${rightInFilter}</strong>`;
            return;
          }
        }
        renderPracticeView();
        return;
      }

      const clearBtn = e.target.closest("[data-prac-clear]");
      if (clearBtn) {
        delete appState.practiceAnswers[clearBtn.dataset.pracClear];
        saveState();
        renderPracticeView();
        return;
      }

      const starBtn = e.target.closest("[data-prac-star]");
      if (starBtn) {
        const qId = starBtn.dataset.pracStar;
        if (appState.starred[qId]) delete appState.starred[qId];
        else appState.starred[qId] = true;
        saveState();
        renderPracticeView();
      }
    });

    // Keyboard shortcuts in Single-Card Practice mode
    window.addEventListener("keydown", (e) => {
      const practiceActive = document.getElementById("view-practice").classList.contains("active");
      if (!practiceActive || practiceState.mode !== "card") return;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)) return;

      const list = getFilteredPracticeQuestions();
      if (!list.length) return;
      const q = list[practiceState.cardIndex];

      const keyMap = { a: "A", b: "B", c: "C", d: "D", "1": "A", "2": "B", "3": "C", "4": "D" };
      const k = e.key.toLowerCase();
      if (keyMap[k] && q) {
        e.preventDefault();
        const chosen = keyMap[k];
        appState.practiceAnswers[q.id] = chosen;
        if (chosen !== q.answer) appState.wrongBank[q.id] = true;
        else delete appState.wrongBank[q.id];
        saveState();
        renderPracticeView();
      } else if (e.key === "ArrowRight" && practiceState.cardIndex < list.length - 1) {
        e.preventDefault();
        practiceState.cardIndex++;
        renderPracticeView();
      } else if (e.key === "ArrowLeft" && practiceState.cardIndex > 0) {
        e.preventDefault();
        practiceState.cardIndex--;
        renderPracticeView();
      }
    });

    // Essays Study events
    document.getElementById("essaysStudyList").addEventListener("click", (e) => {
      const ansBtn = e.target.closest("[data-toggle-essay-ans]");
      if (ansBtn) {
        const wrap = document.getElementById(`essay-ans-wrap-${ansBtn.dataset.toggleEssayAns}`);
        if (wrap) wrap.classList.toggle("hidden");
        return;
      }
      const draftBtn = e.target.closest("[data-toggle-essay-draft]");
      if (draftBtn) {
        const wrap = document.getElementById(`essay-draft-wrap-${draftBtn.dataset.toggleEssayDraft}`);
        if (wrap) wrap.classList.toggle("hidden");
      }
    });

    document.getElementById("essaysStudyList").addEventListener("input", (e) => {
      const id = e.target.dataset.essayDraftInput;
      if (id) {
        appState.essayDrafts[id] = e.target.value;
        saveState();
      }
    });

    document.getElementById("expandAllEssaysBtn").addEventListener("click", () => {
      DATA.essays.forEach((es) => {
        const el = document.getElementById(`essay-ans-wrap-${es.id}`);
        if (el) el.classList.remove("hidden");
      });
    });

    document.getElementById("collapseAllEssaysBtn").addEventListener("click", () => {
      DATA.essays.forEach((es) => {
        const el = document.getElementById(`essay-ans-wrap-${es.id}`);
        if (el) el.classList.add("hidden");
      });
    });

    // Inline shortcuts, per-lesson reset & Floating Quick Menu
    document.addEventListener("click", (e) => {
      const resetLesBtn = e.target.closest("[data-reset-lesson]");
      if (resetLesBtn && !resetLesBtn.disabled) {
        resetLessonProgress(resetLesBtn.dataset.resetLesson);
        return;
      }
      const scBtn = e.target.closest("[data-nav-shortcut]");
      if (scBtn) {
        switchView(scBtn.dataset.navShortcut);
        return;
      }
      const fab = e.target.closest("#fabMenuBtn");
      const pop = document.getElementById("quickNavPopover");
      if (fab && pop) {
        e.stopPropagation();
        pop.classList.toggle("hidden");
        return;
      }
      if (pop && !pop.classList.contains("hidden") && !e.target.closest("#quickNavPopover")) {
        pop.classList.add("hidden");
      }
    });

    const quickThemeBtn = document.getElementById("quickThemeBtn");
    if (quickThemeBtn) {
      quickThemeBtn.addEventListener("click", () => {
        applyTheme(appState.theme === "dark" ? "light" : "dark");
        document.getElementById("quickNavPopover").classList.add("hidden");
      });
    }

    const quickScrollTopBtn = document.getElementById("quickScrollTopBtn");
    if (quickScrollTopBtn) {
      quickScrollTopBtn.addEventListener("click", () => {
        document.getElementById("quickNavPopover").classList.add("hidden");
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    }

    // Smart auto-hide for active exam sticky bar when scrolling down on phone/desktop
    let lastScrollY = window.scrollY;
    window.addEventListener(
      "scroll",
      () => {
        const curY = window.scrollY;
        const stickyBar = document.querySelector(".exam-sticky-bar");
        if (activeExam && stickyBar) {
          if (curY < 80 || curY < lastScrollY - 10) {
            stickyBar.classList.remove("exam-bar--autohide");
          } else if (curY > lastScrollY + 12 && curY > 110) {
            stickyBar.classList.add("exam-bar--autohide");
          }
        }
        lastScrollY = curY;
      },
      { passive: true }
    );
  }

  // Boot
  applyTheme(appState.theme);
  ensureCustomLessonCheckboxes();
  initEvents();
  updateCustomAvailableCount();
  renderDashboard();
})();
