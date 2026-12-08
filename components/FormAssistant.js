/**
 * Form assistant: a chat on the Edit Profile page that creates an Offering or Seeking post.
 *
 * Users can type or speak a request in their own words ("Calculus tutoring, $40 an hour,
 * online"). The backend's form_assistant core understands it, fills in what it can, writes
 * a title and description from the user's words when they don't give one, and asks
 * follow-up questions only for what's missing or invalid, all together in one message. Selling or
 * buying a thing is read as a total price for one item with local pickup, and an In-Person post with
 * no place uses the profile's city and state, or, if the profile has none, the device's current location
 * (the same helper "Connect With Me" uses; asked only when a post needs a place). Every value is checked
 * with the app's own form rules. A post without a bounty gets a one-sentence nudge explaining bounties
 * (and an "Add bounty" button on the summary), never an extra question.
 * Nothing is saved here: the finished post goes to the screen as an unsaved card to review and save.
 *
 * Voice (web): the browser's built-in speech recognition and speech (free). In voice mode the
 * assistant reads its replies aloud and listens again after each question, so the whole
 * conversation can be hands-free. Where the browser has no speech recognition (Firefox, phones
 * for now), the mic button is hidden and typing works as usual.
 */
import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Modal, Platform, ScrollView, Text, TextInput, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { FORM_ASSISTANT_ENDPOINT } from "../apiConfig";
import { fetchMiddleware as fetch } from "../utils/httpMiddleware";
import { resolveMeetingCityStateFromDevice } from "../utils/resolveMeetingLocationFromGeo";

const PURPLE = "#9C45F7";
const KIND_LABEL = { offering: "Offering", seeking: "Seeking post" };
const NEUTRAL_CHOICES = ["no", "na", "none"]; // pre-selected: "No", "Not applicable", "No bounty"
const GREETING =
  "Hi! Tell me what you'd like to offer or what you're looking for, in your own words. For example: \"Calculus tutoring, $40 an hour, online.\" You can also pick one below and I'll ask step by step.";
// A confirmation is the whole message ("yes", "add it to my profile"), never just its first word:
// "Add location from my profile..." is a change, not a yes.
const YES_ONLY = /^(?:yes|yeah|yep|yup|sure|ok|okay|perfect|great|sounds good|looks good|correct|confirm|go ahead|do it|please do)(?:\s+please)?[\s.!]*$/i;
const ADD_IT = /^(?:(?:yes|yeah|yep|sure|ok|okay)[\s,]+)?(?:please\s+)?(?:add|post|save)\s+(?:it|this)(?:\s+to\s+(?:my\s+)?profile)?(?:\s+please)?[\s.!]*$/i;
const isConfirmation = (text) => YES_ONLY.test(text) || ADD_IT.test(text);
const NO_ONLY = /^(no|nope|start over|cancel|never ?mind)[.!]?$/i;

const isWeb = Platform.OS === "web" && typeof window !== "undefined";
const SpeechRecognition = isWeb ? window.SpeechRecognition || window.webkitSpeechRecognition : null;
const canSpeak = isWeb && "speechSynthesis" in window;

// What went wrong with voice input, in plain words (every failure gets a message, never silence).
const VOICE_ERRORS = {
  "not-allowed":
    "I can't use the microphone. Allow it for this site (tap the lock or \"aA\" icon next to the web address), then tap the mic again. Or type instead.",
  "service-not-allowed":
    "Speech recognition is turned off in this browser. On a Mac with Safari, turn on Dictation (System Settings > Keyboard > Dictation), or use Chrome. You can also type.",
  "audio-capture": "I couldn't find a microphone. Check that one is connected and not being used by another app, then try again.",
  network: "Speech recognition needs an internet connection (the browser sends the audio to its speech service). Check your connection and try again.",
  "no-speech": "I didn't catch that. Tap the mic and start speaking, or type instead.",
  "language-not-supported": "This browser can't recognize speech in your language. Try Chrome, or type instead.",
};

async function callAssistant(path, body) {
  const res = await fetch(`${FORM_ASSISTANT_ENDPOINT}/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.message || "The assistant isn't available right now.");
  return data;
}

// Starting values for a question's fields.
function initialValues(question) {
  const values = {};
  for (const field of question?.fields || []) {
    if (field.type === "multi_choice") values[field.name] = [];
    else if (field.type === "choice") values[field.name] = field.options.find((o) => NEUTRAL_CHOICES.includes(o.value))?.value || "";
    else values[field.name] = "";
  }
  return values;
}

// The user's tapped answer as a short chat bubble, e.g. "40 · /hr · unlimited".
function describeAnswer(question, values) {
  const parts = [];
  for (const field of question.fields) {
    const value = values[field.name];
    const labelOf = (v) => field.options?.find((o) => o.value === v)?.label || v;
    if (field.type === "text" && String(value || "").trim()) parts.push(String(value).trim());
    if (field.type === "choice" && value) parts.push(labelOf(value));
    if (field.type === "multi_choice" && value?.length) parts.push(value.map(labelOf).join(", "));
  }
  return parts.join(" · ") || "Skip";
}

function FieldInput({ field, value, onChange, darkMode }) {
  const labelStyle = { fontSize: 13, fontWeight: "600", marginBottom: 6, color: darkMode ? "#ddd" : "#333" };
  const label = `${field.label}${field.required ? "" : " (optional)"}`;
  if (field.type === "text") {
    const long = field.name === "description" || field.name === "detail";
    return (
      <View style={{ marginBottom: 10 }}>
        <Text style={labelStyle}>{label}</Text>
        <TextInput
          value={value}
          onChangeText={onChange}
          placeholder={field.hint || ""}
          placeholderTextColor={darkMode ? "#777" : "#999"}
          maxLength={field.max_length}
          multiline={long}
          style={{
            borderWidth: 1,
            borderColor: darkMode ? "#444" : "#ccc",
            borderRadius: 8,
            paddingHorizontal: 10,
            paddingVertical: 8,
            minHeight: long ? 70 : undefined,
            color: darkMode ? "#fff" : "#000",
            backgroundColor: darkMode ? "#2a2a2a" : "#fff",
          }}
        />
      </View>
    );
  }
  const multiple = field.type === "multi_choice";
  return (
    <View style={{ marginBottom: 10 }}>
      <Text style={labelStyle}>{label}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {field.options.map((option) => {
          const selected = multiple ? (value || []).includes(option.value) : value === option.value;
          const next = multiple ? (selected ? value.filter((v) => v !== option.value) : [...(value || []), option.value]) : option.value;
          return (
            <TouchableOpacity
              key={option.value}
              onPress={() => onChange(next)}
              style={{
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: 16,
                borderWidth: 1,
                borderColor: PURPLE,
                backgroundColor: selected ? PURPLE : "transparent",
              }}
            >
              <Text style={{ fontSize: 13, color: selected ? "#fff" : PURPLE, fontWeight: "600" }}>{option.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

function Button({ label, onPress, primary = true, disabled = false }) {
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled}
      style={{
        flex: 1,
        paddingVertical: 10,
        borderRadius: 20,
        alignItems: "center",
        backgroundColor: primary ? PURPLE : "transparent",
        borderWidth: 1,
        borderColor: PURPLE,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <Text style={{ color: primary ? "#fff" : PURPLE, fontWeight: "700" }}>{label}</Text>
    </TouchableOpacity>
  );
}


export default function FormAssistant({ visible, onClose, onComplete, darkMode = false, profileAddress = null }) {
  const [messages, setMessages] = useState([]);
  const [kind, setKind] = useState(null);
  const [draft, setDraft] = useState(null);
  const [questions, setQuestions] = useState([]); // what's still needed, answered together
  const [values, setValues] = useState({}); // { step: { field: value } }
  const [summary, setSummary] = useState(null); // set when the post is ready to add
  const [bountyQuestion, setBountyQuestion] = useState(null); // for "Add bounty" on the summary
  const [askKind, setAskKind] = useState(false); // "Offering or Seeking?" after an unclear request
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [input, setInput] = useState("");
  const [listening, setListening] = useState(false);
  const [voiceOn, setVoiceOn] = useState(false); // read replies aloud and listen again (hands-free)

  const scrollRef = useRef(null);
  const recognitionRef = useRef(null);
  const voiceOnRef = useRef(false);
  const doneRef = useRef(false);
  const pendingTextRef = useRef(""); // a request waiting for "Offering or Seeking?"
  const prefillsRef = useRef({}); // suggestions for later questions, e.g. In-Person for the mode question
  const flowRef = useRef("smart"); // "smart": typed/spoken request; "guided": every step in order
  const handleTextRef = useRef(null); // the latest handleText, for speech results
  const locationTriedRef = useRef(false); // the device's location is requested at most once per session
  const detectedLocationRef = useRef(null); // { city, state } from the device, when the profile has none
  const bountyNudgedRef = useRef(false); // the bounty nudge appears once among the follow-up questions
  const micCheckedRef = useRef(false); // the microphone was checked (permission and device) this session
  const queueRef = useRef([]); // more items from the same message ("a TV and a faucet"): one post each

  voiceOnRef.current = voiceOn;
  doneRef.current = done;

  // Where an In-Person post is, when the message names no place: the profile's city and state first,
  // otherwise the device's current location (once it has been detected).
  const profileHasPlace = !!(profileAddress?.city || profileAddress?.state);
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const context = {
    ...(profileHasPlace
      ? { city: profileAddress?.city || "", state: profileAddress?.state || "" }
      : detectedLocationRef.current || { city: "", state: "" }),
    today, // the user's local date, for "today" and "this week"
  };

  const locationOf = (forKind, d) => (d || {})[forKind === "offering" ? "profile_expertise_location" : "profile_wish_location"];

  // An In-Person post still without a place (the profile has none): try the device's current location
  // once. If that's denied or unavailable, add the (optional) location question instead.
  const withLocation = async (forKind, result) => {
    if (!result?.needs_location || locationTriedRef.current) return result;
    locationTriedRef.current = true;
    let here = null;
    try {
      here = await resolveMeetingCityStateFromDevice();
    } catch (e) {
      here = null;
    }
    if (here?.city || here?.state) {
      detectedLocationRef.current = { city: here.city || "", state: here.state || "" };
      const checked = await callAssistant("check", { kind: forKind, draft: result.draft, context: { ...detectedLocationRef.current, today } });
      return {
        ...result,
        ...checked,
        notes: [...(result.notes || []), `Location: ${locationOf(forKind, checked.draft)}, from your current location.`],
      };
    }
    const questions = [...(result.questions || []), result.location_question].filter(Boolean);
    return { ...result, ready: false, questions };
  };

  // ---------------------------------------------------------------- voice (web)
  const stopListening = () => {
    try {
      recognitionRef.current?.stop();
    } catch (e) {
      // already stopped
    }
  };

  const voiceOff = () => {
    setVoiceOn(false);
    voiceOnRef.current = false;
  };

  // Listens until the user finishes: through pauses, stopping after ~2 seconds of silence once they've
  // spoken, or after 8 seconds if they never start. Words are kept even if the browser never marks
  // them "final" (phone Safari often doesn't). fromTap: started by tapping the mic, not automatically.
  const startListening = async (fromTap = false) => {
    if (!SpeechRecognition || recognitionRef.current) return;
    if (canSpeak) window.speechSynthesis.cancel(); // don't listen to ourselves

    // Check the microphone once: a clear message if it's blocked or missing, instead of silence.
    if (!micCheckedRef.current && navigator.mediaDevices?.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach((track) => track.stop());
        micCheckedRef.current = true;
      } catch (e) {
        voiceOff();
        addMessage("assistant", e?.name === "NotFoundError" ? VOICE_ERRORS["audio-capture"] : VOICE_ERRORS["not-allowed"]);
        return;
      }
    }

    const recognition = new SpeechRecognition();
    recognition.lang = navigator.language || "en-US";
    recognition.interimResults = true;
    recognition.continuous = true; // don't stop at the first pause
    recognition.maxAlternatives = 1;

    let finalText = "";
    let interimText = "";
    let lastError = "";
    let timer = null;
    const stopAfter = (ms) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        try {
          recognition.stop();
        } catch (e) {
          // already stopped
        }
      }, ms);
    };

    recognition.onstart = () => stopAfter(8000); // nothing said within 8 seconds: stop
    recognition.onresult = (event) => {
      // Rebuilt from all results each time, so nothing is counted twice. Each pause starts a new
      // segment, which the browser capitalizes ("...Thursday A weekly charge..."): those become sentences.
      const join = (text, piece) => {
        const s = piece.trim();
        if (!s) return text;
        if (!text) return s;
        return /[.!?,]$/.test(text) || !/^[A-Z]/.test(s) ? `${text} ${s}` : `${text}. ${s}`;
      };
      let fin = "";
      let inter = "";
      for (let i = 0; i < event.results.length; i += 1) {
        const result = event.results[i];
        if (result.isFinal) fin = join(fin, result[0].transcript);
        else inter = join(inter, result[0].transcript);
      }
      finalText = fin;
      interimText = inter;
      setInput(join(fin, inter));
      stopAfter(2000); // they're talking: stop ~2 seconds after they finish
    };
    recognition.onerror = (event) => {
      lastError = event.error;
    };
    recognition.onend = () => {
      clearTimeout(timer);
      recognitionRef.current = null;
      setListening(false);
      const text = interimText ? (finalText ? `${finalText} ${interimText}` : interimText).trim() : finalText.trim();
      if (text) {
        handleTextRef.current?.(text);
        return;
      }
      if (lastError === "aborted") return;
      if (!fromTap && (!lastError || lastError === "no-speech")) return; // hands-free and nothing said: stay quiet
      if ((lastError === "not-allowed" || lastError === "service-not-allowed") && !fromTap) {
        // Phones only let the mic start from a tap, so hands-free listening can be blocked.
        addMessage("assistant", "Tap the mic to answer.");
        return;
      }
      if (lastError === "not-allowed" || lastError === "service-not-allowed") voiceOff();
      addMessage("assistant", VOICE_ERRORS[lastError] || VOICE_ERRORS["no-speech"]);
    };

    recognitionRef.current = recognition;
    setListening(true);
    try {
      recognition.start();
    } catch (e) {
      recognitionRef.current = null;
      setListening(false);
    }
  };

  // Reads a reply aloud in voice mode, then listens for the answer (unless we're finished).
  const speak = (text) => {
    if (!voiceOnRef.current || !canSpeak) return;
    window.speechSynthesis.cancel();
    const utterance = new window.SpeechSynthesisUtterance(text.replace(/\n+/g, ". "));
    utterance.rate = 1.02;
    utterance.lang = navigator.language || "en-US";
    let finished = false;
    const listenAgain = () => {
      if (finished) return;
      finished = true;
      if (voiceOnRef.current && !doneRef.current) startListening(false);
    };
    utterance.onend = listenAgain;
    utterance.onerror = listenAgain;
    // Some browsers never report the end of a long reply: listen anyway once it has finished.
    const watch = setInterval(() => {
      if (!window.speechSynthesis.speaking) {
        clearInterval(watch);
        listenAgain();
      }
    }, 500);
    setTimeout(() => clearInterval(watch), (text.split(/\s+/).length / 2 + 15) * 1000);
    window.speechSynthesis.speak(utterance);
  };

  const toggleMic = () => {
    if (listening) {
      stopListening(); // stops now; whatever was said is sent
      return;
    }
    setVoiceOn(true);
    voiceOnRef.current = true;
    startListening(true);
  };

  const toggleVoice = () => {
    const next = !voiceOn;
    setVoiceOn(next);
    voiceOnRef.current = next;
    if (!next) {
      stopListening();
      if (canSpeak) window.speechSynthesis.cancel();
    }
  };


  // ---------------------------------------------------------------- conversation
  const addMessage = (from, text) => setMessages((prev) => [...prev, { from, text }]);
  const reply = (text) => {
    addMessage("assistant", text);
    speak(text);
  };

  const reset = () => {
    stopListening();
    setMessages([{ from: "assistant", text: GREETING }]);
    setKind(null);
    setDraft(null);
    setQuestions([]);
    setValues({});
    setSummary(null);
    setBountyQuestion(null);
    setAskKind(false);
    setDone(false);
    setInput("");
    pendingTextRef.current = "";
    prefillsRef.current = {};
    flowRef.current = "smart";
    bountyNudgedRef.current = false;
    queueRef.current = [];
  };

  useEffect(() => {
    if (visible && !messages.length) reset();
    if (!visible) {
      stopListening();
      if (canSpeak) window.speechSynthesis.cancel();
    }
  }, [visible]);

  useEffect(() => {
    const timer = setTimeout(() => scrollRef.current?.scrollToEnd?.({ animated: true }), 60);
    return () => clearTimeout(timer);
  }, [messages, questions, summary, busy]);

  const run = async (work) => {
    setBusy(true);
    try {
      await work();
    } catch (e) {
      reply(e instanceof TypeError ? "I couldn't reach the server. Check your connection and try again." : e.message);
    } finally {
      setBusy(false);
    }
  };

  // Show these questions (all at once), with any suggested answers filled in.
  const ask = (list, prefillByStep = {}) => {
    setSummary(null);
    setQuestions(list);
    const next = {};
    for (const q of list) {
      next[q.step] = { ...initialValues(q), ...(prefillsRef.current[q.step] || {}), ...(prefillByStep[q.step] || {}) };
    }
    setValues(next);
  };

  // The follow-up questions; the first time, with a one-sentence bounty nudge if there's no bounty yet.
  const askMessage = (list, nudge = "") => {
    let message =
      list.length === 1 ? list[0].question : `Almost done! I just need:\n${list.map((q) => `- ${q.question}`).join("\n")}\n\nAnswer below, or type it all in one message.`;
    if (nudge && !bountyNudgedRef.current) {
      bountyNudgedRef.current = true;
      message += `\n\n${nudge}`;
    }
    return message;
  };

  // The summary always mentions the bounty option while there's no bounty.
  const readyMessage = (forKind, lines, nudge) =>
    `Here's your ${KIND_LABEL[forKind]}:\n\n${lines.join("\n")}\n\n` +
    (nudge ? `${nudge} Or tap Add bounty.\n\n` : "") +
    "Should I add it to your profile?";

  const showSummary = (forKind, lines, extras = {}) => {
    setQuestions([]);
    setSummary(lines);
    setBountyQuestion(extras.bounty_reminder ? extras.bounty : null);
    return readyMessage(forKind, lines, extras.bounty_reminder ? extras.bounty_nudge : "");
  };

  // A typed or spoken request: understood by the backend, which says what (if anything) is still needed.
  const applyInterpretation = (result) => {
    if (result.new_request) {
      prefillsRef.current = {};
      bountyNudgedRef.current = false;
      setDone(false);
      doneRef.current = false;
    }
    flowRef.current = "smart";
    if (result.queue?.length) queueRef.current = [...result.queue]; // the other items come next
    prefillsRef.current = { ...prefillsRef.current, ...(result.prefills || {}) };
    setKind(result.kind);
    setDraft(result.draft);
    setAskKind(false);
    const parts = [...(result.errors || []), ...(result.notes || [])];
    if (result.ready) {
      parts.push(showSummary(result.kind, result.summary, result));
    } else if (result.questions?.length) {
      ask(result.questions, { [result.next_step]: result.prefill || {} });
      parts.push(askMessage(result.questions, result.bounty_nudge));
    }
    reply(parts.join("\n\n"));
  };

  const interpretText = async (text, forKind) => {
    const result = await callAssistant("interpret", {
      text,
      kind: forKind || kind || undefined,
      draft: draft || undefined,
      context,
      expecting: questions.map((q) => q.step), // so short replies like "30 days" or "no" are understood
    });
    if (result.needs_kind) {
      pendingTextRef.current = text;
      setAskKind(true);
      reply("Is this something you're offering, or something you're looking for?");
      return;
    }
    applyInterpretation(await withLocation(result.kind, result));
  };

  const handleText = (raw) =>
    run(async () => {
      const text = String(raw || "").trim();
      if (!text) return;
      setInput("");
      addMessage("user", text);
      if (done) {
        // A new request after "Added!": start a new post with it.
        setDone(false);
        doneRef.current = false;
        setDraft(null);
        setKind(null);
        setQuestions([]);
        prefillsRef.current = {};
        const result = await callAssistant("interpret", { text, context });
        if (result.needs_kind) {
          pendingTextRef.current = text;
          setAskKind(true);
          reply("Is this something you're offering, or something you're looking for?");
          return;
        }
        applyInterpretation(await withLocation(result.kind, result));
        return;
      }
      if (summary) {
        if (isConfirmation(text)) {
          addToProfile();
          return;
        }
        if (NO_ONLY.test(text)) {
          reset(); // shows the greeting again
          speak(GREETING);
          return;
        }
      }
      await interpretText(text);
    });
  handleTextRef.current = handleText;

  const chooseKind = (chosen) =>
    run(async () => {
      addMessage("user", chosen === "offering" ? "An Offering" : "A Seeking post");
      setAskKind(false);
      if (pendingTextRef.current) {
        const text = pendingTextRef.current;
        pendingTextRef.current = "";
        await interpretText(text, chosen);
        return;
      }
      const data = await callAssistant("start", { kind: chosen }); // step by step from the beginning
      flowRef.current = "guided";
      setKind(chosen);
      setDraft(data.draft);
      ask([data.next]);
      reply(data.next.question);
    });

  // Ready? Show the summary. Otherwise ask everything that's still missing, together.
  const showReview = async (forKind, currentDraft) => {
    const checked = await callAssistant("check", { kind: forKind, draft: currentDraft, context });
    const result = await withLocation(forKind, checked);
    if (result.draft) setDraft(result.draft); // the city may have been filled in
    const notes = (result.notes || []).join("\n\n");
    if (result.ready) {
      reply([notes, showSummary(forKind, result.summary, result)].filter(Boolean).join("\n\n"));
    } else if (result.questions?.length) {
      ask(result.questions);
      reply([notes, askMessage(result.questions, result.bounty_nudge)].filter(Boolean).join("\n\n"));
    }
  };

  // Answers from the fields below the chat (one or several questions at once).
  const sendAnswers = (skip = false) =>
    run(async () => {
      const list = questions;
      addMessage("user", skip ? "Skip" : list.map((q) => describeAnswer(q, values[q.step] || {})).join("  |  "));
      let current = draft;
      const failed = [];
      const errors = [];
      let guidedNext = null;
      for (const q of list) {
        const result = await callAssistant("answer", { kind, draft: current, step: q.step, answer: skip ? {} : values[q.step] || {}, context });
        if (result.errors?.length) {
          failed.push(q);
          errors.push(...result.errors);
        } else {
          current = result.draft;
          guidedNext = result.next;
        }
      }
      setDraft(current);
      if (failed.length) {
        setQuestions(failed); // only the ones that need fixing stay open; other answers are kept
        reply(errors.join(" "));
        return;
      }
      if (flowRef.current === "guided" && guidedNext && guidedNext.step !== "review") {
        ask([guidedNext]); // step by step: the next step in order
        reply(guidedNext.question);
        return;
      }
      await showReview(kind, current); // only what's still missing, then the summary
    });

  const askBounty = () => {
    if (!bountyQuestion) return;
    flowRef.current = "smart";
    setBountyQuestion(null);
    ask([bountyQuestion]);
    reply(bountyQuestion.question);
  };

  const addToProfile = () => {
    // Helper fields (names starting with "_") stay here; the form gets the card itself.
    const card = Object.fromEntries(Object.entries(draft || {}).filter(([key]) => !key.startsWith("_")));
    onComplete?.(kind, card);
    setSummary(null);
    setQuestions([]);
    setBountyQuestion(null);
    setDone(true);
    doneRef.current = true;
    stopListening();
    reply(`Added! Your ${KIND_LABEL[kind]} is in the ${kind === "offering" ? "Offering" : "Seeking"} section. Review it, then tap Save.`);
    if (queueRef.current.length) {
      const next = queueRef.current.shift();
      setTimeout(() => startNextItem(next), 300);
    }
  };

  // The next item from a message that described several ("a TV and a faucet"): its own post.
  const startNextItem = (next) =>
    run(async () => {
      setDone(false);
      doneRef.current = false;
      setDraft(null);
      setKind(null);
      setQuestions([]);
      setSummary(null);
      prefillsRef.current = {};
      bountyNudgedRef.current = false;
      const result = await callAssistant("interpret", { text: next.text, context });
      const final = await withLocation(result.kind, result);
      applyInterpretation({ ...final, notes: [`Next, the ${next.title}.`, ...(final.notes || []).filter((n) => !n.includes("edit them"))] });
    });

  const close = () => {
    stopListening();
    if (canSpeak) window.speechSynthesis.cancel();
    onClose?.();
  };

  // Web: Enter sends, Shift+Enter starts a new line.
  const onInputKeyPress = (e) => {
    if (!isWeb) return;
    const { key, shiftKey } = e.nativeEvent || {};
    if (key === "Enter" && !shiftKey) {
      e.preventDefault?.();
      if (!busy && input.trim()) handleText(input);
    }
  };

  if (!visible) return null;

  const bg = darkMode ? "#1e1e1e" : "#fff";
  const text = darkMode ? "#fff" : "#000";
  const border = darkMode ? "#333" : "#eee";
  const allOptional = questions.length > 0 && questions.every((q) => q.fields.length > 0 && q.fields.every((f) => !f.required));
  const showKindChoice = !busy && !done && (askKind || (!kind && !questions.length && !summary));

  return (
    <Modal visible transparent animationType={isWeb ? "fade" : "slide"} onRequestClose={close}>
      <View
        style={{
          flex: 1,
          backgroundColor: "rgba(0,0,0,0.35)",
          justifyContent: isWeb ? "flex-start" : "flex-end",
          alignItems: isWeb ? "flex-end" : "stretch",
        }}
      >
        <View
          style={[
            { backgroundColor: bg, overflow: "hidden" },
            isWeb ? { width: "100%", maxWidth: 420, height: "100%" } : { height: "88%", borderTopLeftRadius: 16, borderTopRightRadius: 16 },
          ]}
        >
          {/* Header */}
          <View style={{ flexDirection: "row", alignItems: "center", padding: 14, borderBottomWidth: 1, borderBottomColor: border }}>
            <Ionicons name='sparkles' size={20} color={PURPLE} />
            <View style={{ flex: 1, marginLeft: 8 }}>
              <Text style={{ fontSize: 16, fontWeight: "700", color: text }}>Assistant</Text>
              <Text style={{ fontSize: 12, color: darkMode ? "#aaa" : "#777" }}>
                {listening ? "Listening..." : "Creates an Offering or Seeking post with you"}
              </Text>
            </View>
            {canSpeak && (
              <TouchableOpacity onPress={toggleVoice} accessibilityLabel={voiceOn ? "Turn voice off" : "Turn voice on"} style={{ padding: 6 }}>
                <Ionicons name={voiceOn ? "volume-high" : "volume-mute"} size={20} color={voiceOn ? PURPLE : text} />
              </TouchableOpacity>
            )}
            <TouchableOpacity
              onPress={() => {
                reset();
              }}
              accessibilityLabel='Start over'
              style={{ padding: 6 }}
            >
              <Ionicons name='refresh' size={20} color={text} />
            </TouchableOpacity>
            <TouchableOpacity onPress={close} accessibilityLabel='Close assistant' style={{ padding: 6 }}>
              <Ionicons name='close' size={22} color={text} />
            </TouchableOpacity>
          </View>

          {/* Conversation */}
          <ScrollView ref={scrollRef} style={{ flex: 1 }} contentContainerStyle={{ padding: 14, gap: 8 }}>
            {messages.map((m, i) => (
              <View
                key={i}
                style={{
                  alignSelf: m.from === "user" ? "flex-end" : "flex-start",
                  maxWidth: "85%",
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  borderRadius: 14,
                  backgroundColor: m.from === "user" ? PURPLE : darkMode ? "#2d2d2d" : "#f1f1f4",
                }}
              >
                <Text style={{ color: m.from === "user" ? "#fff" : text, fontSize: 14, lineHeight: 20 }}>{m.text}</Text>
              </View>
            ))}
            {busy && <ActivityIndicator color={PURPLE} style={{ alignSelf: "flex-start", marginTop: 4 }} />}
          </ScrollView>

          {/* Quick choices for the current step */}
          <View style={{ paddingHorizontal: 14, paddingTop: 10, borderTopWidth: 1, borderTopColor: border }}>
            {showKindChoice && (
              <View style={{ flexDirection: "row", gap: 8, marginBottom: 10 }}>
                <Button label='Offering' primary={false} onPress={() => chooseKind("offering")} />
                <Button label='Seeking' primary={false} onPress={() => chooseKind("seeking")} />
              </View>
            )}

            {questions.length > 0 && !busy && !done && (
              <View>
                <ScrollView style={{ maxHeight: 280 }} keyboardShouldPersistTaps='handled'>
                  {questions.map((q) => (
                    <View key={q.step} style={{ marginBottom: questions.length > 1 ? 6 : 0 }}>
                      {questions.length > 1 && (
                        <Text style={{ fontSize: 14, fontWeight: "700", marginBottom: 6, color: text }}>{q.title}</Text>
                      )}
                      {q.fields.map((field) => (
                        <FieldInput
                          key={field.name}
                          field={field}
                          value={values[q.step]?.[field.name]}
                          darkMode={darkMode}
                          onChange={(v) => setValues((prev) => ({ ...prev, [q.step]: { ...(prev[q.step] || {}), [field.name]: v } }))}
                        />
                      ))}
                    </View>
                  ))}
                </ScrollView>
                <View style={{ flexDirection: "row", gap: 8, marginBottom: 10 }}>
                  {allOptional && <Button label='Skip' primary={false} onPress={() => sendAnswers(true)} />}
                  <Button label='Send' onPress={() => sendAnswers(false)} />
                </View>
              </View>
            )}

            {summary && !busy && (
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
                <Button
                  label='Start over'
                  primary={false}
                  onPress={() => {
                    reset();
                  }}
                />
                {bountyQuestion && <Button label='Add bounty' primary={false} onPress={askBounty} />}
                <Button label='Add to my profile' onPress={addToProfile} />
              </View>
            )}

            {done && !busy && (
              <View style={{ flexDirection: "row", gap: 8, marginBottom: 10 }}>
                <Button label='Create another' primary={false} onPress={reset} />
                <Button label='Close' onPress={close} />
              </View>
            )}
          </View>

          {/* Type or speak */}
          {!done && (
            <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8, paddingHorizontal: 14, paddingBottom: 14 }}>
              <TextInput
                value={input}
                onChangeText={setInput}
                onKeyPress={onInputKeyPress}
                multiline
                textAlignVertical='top'
                scrollEnabled
                placeholder={
                  listening
                    ? "Listening..."
                    : summary
                    ? "Say yes to add it, or tell me what to change"
                    : 'Type your request, e.g. "Selling my bike for $80" (Shift+Enter for a new line)'
                }
                placeholderTextColor={darkMode ? "#777" : "#999"}
                editable={!busy}
                style={{
                  flex: 1,
                  borderWidth: 1,
                  borderColor: listening ? PURPLE : darkMode ? "#444" : "#ccc",
                  borderRadius: 14,
                  paddingHorizontal: 14,
                  paddingVertical: 10,
                  fontSize: 15,
                  lineHeight: 21,
                  minHeight: 125, // about 5 lines
                  maxHeight: 190, // scrolls after that
                  color: text,
                  backgroundColor: darkMode ? "#2a2a2a" : "#fff",
                }}
              />
              {SpeechRecognition && (
                <TouchableOpacity
                  onPress={toggleMic}
                  disabled={busy}
                  accessibilityLabel={listening ? "Stop listening" : "Speak"}
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 20,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: listening ? "#e53935" : "transparent",
                    borderWidth: 1,
                    borderColor: listening ? "#e53935" : PURPLE,
                  }}
                >
                  <Ionicons name={listening ? "stop" : "mic"} size={18} color={listening ? "#fff" : PURPLE} />
                </TouchableOpacity>
              )}
              <TouchableOpacity
                onPress={() => handleText(input)}
                disabled={busy || !input.trim()}
                accessibilityLabel='Send'
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 20,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: PURPLE,
                  opacity: busy || !input.trim() ? 0.5 : 1,
                }}
              >
                <Ionicons name='arrow-up' size={18} color='#fff' />
              </TouchableOpacity>
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}
