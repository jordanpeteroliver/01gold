import { GoogleGenAI } from "@google/genai";
const ai = new GoogleGenAI({ apiKey: "test" });
const sessionPromise = ai.live.connect({ model: "gemini-2.5-flash-native-audio-preview-09-2025" });
sessionPromise.then(session => {
  console.log(session.tLiveClientContent.toString());
}).catch(e => console.error(e));
