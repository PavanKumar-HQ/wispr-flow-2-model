package ai.voxquest.data

import java.util.Locale

enum class EnhancementMode(val label: String) {
    NATURAL("Natural"),
    CONCISE("Concise"),
    PROFESSIONAL("Professional"),
    AI_PROMPT("AI Prompt");

    fun next(): EnhancementMode {
        val all = values()
        return all[(ordinal + 1) % all.size]
    }
}

object VoxTranscriptFormatter {

    private val contractions = mapOf(
        "im" to "I'm",
        "ive" to "I've",
        "ill" to "I'll",
        "id" to "I'd",
        "dont" to "don't",
        "doesnt" to "doesn't",
        "didnt" to "didn't",
        "cant" to "can't",
        "couldnt" to "couldn't",
        "wouldnt" to "wouldn't",
        "shouldnt" to "shouldn't",
        "wont" to "won't",
        "isnt" to "isn't",
        "arent" to "aren't",
        "wasnt" to "wasn't",
        "werent" to "weren't",
        "havent" to "haven't",
        "hasnt" to "hasn't",
        "hadnt" to "hadn't",
        "youre" to "you're",
        "youve" to "you've",
        "youll" to "you'll",
        "theyre" to "they're",
        "theyve" to "they've",
        "weve" to "we've",
        "thats" to "that's",
        "whats" to "what's",
        "heres" to "here's",
        "theres" to "there's",
        "lets" to "let's"
    )

    private val emphaticDoubles = setOf("no", "very", "so", "really", "too", "wait", "bye")

    private val questionStarters = listOf(
        "how is", "how are", "how do", "how did", "how can", "how could", "how would", "how will", "how much", "how many",
        "what is", "what are", "what was", "what were", "what do", "what did", "what can", "what if", "what's",
        "why is", "why are", "why do", "why did", "why can't", "why won't",
        "where is", "where are", "where do", "where did", "where can",
        "when is", "when are", "when do", "when did", "when will",
        "who is", "who are", "who did", "who can",
        "can you", "could you", "would you", "will you", "do you", "did you", "are you", "is it", "is there", "are there"
    )

    private val techTerms = mapOf(
        "voxquest" to "VoxQuest",
        "chatgpt" to "ChatGPT",
        "openai" to "OpenAI",
        "github" to "GitHub",
        "typescript" to "TypeScript",
        "javascript" to "JavaScript",
        "postgresql" to "PostgreSQL",
        "macos" to "macOS",
        "iphone" to "iPhone",
        "android" to "Android",
        "api" to "API",
        "sql" to "SQL",
        "json" to "JSON"
    )

    fun format(raw: String, mode: EnhancementMode = EnhancementMode.NATURAL): String {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return ""

        // 1. Spoken punctuation & newlines
        var text = trimmed
            .replace(Regex("""\b(new line|newline)\b""", RegexOption.IGNORE_CASE), "\n")
            .replace(Regex("""\b(question mark)\b""", RegexOption.IGNORE_CASE), "?")
            .replace(Regex("""\b(exclamation mark|exclamation point)\b""", RegexOption.IGNORE_CASE), "!")
            .replace(Regex("""\b(full stop|period)\b""", RegexOption.IGNORE_CASE), ".")
            .replace(Regex("""\bcomma\b""", RegexOption.IGNORE_CASE), ",")

        // 2. Remove speech hesitation fillers ("um", "uh", "erm")
        text = text.replace(Regex("""\b(um+|uh+|erm+)\b,?\s*""", RegexOption.IGNORE_CASE), "")

        // 3. Collapse accidental stutters while keeping emphatic doubles
        val words = text.split(Regex("""\s+""")).filter { it.isNotEmpty() }
        val deduped = mutableListOf<String>()
        for (w in words) {
            val prev = deduped.lastOrNull()
            val cleanLower = w.lowercase(Locale.ROOT).trimEnd('.', ',', '?', '!')
            if (prev != null &&
                prev.lowercase(Locale.ROOT).trimEnd('.', ',', '?', '!') == cleanLower &&
                cleanLower !in emphaticDoubles
            ) {
                continue
            }
            deduped.add(w)
        }

        // 4. Normalize contractions, standalone "I", and tech terms
        val normalized = deduped.map { token ->
            val leading = token.takeWhile { !it.isLetterOrDigit() }
            val trailing = token.takeLastWhile { !it.isLetterOrDigit() }
            val core = token.drop(leading.length).dropLast(trailing.length)
            if (core.isEmpty()) {
                token
            } else {
                val lower = core.lowercase(Locale.ROOT)
                val replaced = when {
                    lower == "i" -> "I"
                    contractions.containsKey(lower) -> contractions.getValue(lower)
                    techTerms.containsKey(lower) -> techTerms.getValue(lower)
                    else -> core
                }
                "$leading$replaced$trailing"
            }
        }

        var joined = normalized.joinToString(" ")
            .replace(Regex("""\s+([,.?!])"""), "$1")
            .trim()

        if (joined.isEmpty()) return ""

        // 5. Insert comma before embedded question clauses like "hey hi hello how is it going"
        val lowerJoined = joined.lowercase(Locale.ROOT)
        for (q in questionStarters) {
            val idx = lowerJoined.indexOf(" $q ")
            if (idx > 0 && joined[idx - 1] !in charArrayOf(',', '.', '?', '!')) {
                joined = joined.substring(0, idx) + ", " + joined.substring(idx + 1)
                break
            }
        }

        // 6. Capitalize first character and after sentence-ending punctuation
        joined = capitalizeSentences(joined)

        // 7. Ensure trailing punctuation
        if (joined.last() !in charArrayOf('.', '?', '!', ':')) {
            val lowerFinal = joined.lowercase(Locale.ROOT)
            val isQuestion = questionStarters.any { q ->
                lowerFinal.startsWith("$q ") || lowerFinal.contains(", $q ") || lowerFinal.contains("? $q ")
            }
            joined += if (isQuestion) "?" else "."
        }

        return applyMode(joined, mode)
    }

    private fun capitalizeSentences(input: String): String {
        val sb = StringBuilder(input.length)
        var capNext = true
        for (ch in input) {
            if (capNext && ch.isLetter()) {
                sb.append(ch.uppercaseChar())
                capNext = false
            } else {
                sb.append(ch)
                if (ch == '.' || ch == '?' || ch == '!' || ch == '\n') {
                    capNext = true
                }
            }
        }
        return sb.toString()
    }

    private fun applyMode(formatted: String, mode: EnhancementMode): String {
        return when (mode) {
            EnhancementMode.NATURAL -> formatted
            EnhancementMode.CONCISE -> {
                val stripped = formatted
                    .replace(Regex("""^(Hey|Hi|Hello|So|Basically|Actually|Well),?\s+""", RegexOption.IGNORE_CASE), "")
                    .trim()
                if (stripped.isEmpty()) formatted else capitalizeSentences(stripped)
            }
            EnhancementMode.PROFESSIONAL -> {
                val clean = formatted
                    .replace(Regex("""^(Hey|Hi)\b""", RegexOption.IGNORE_CASE), "Hello")
                    .replace(Regex("""\bcan't\b""", RegexOption.IGNORE_CASE), "cannot")
                    .replace(Regex("""\bwon't\b""", RegexOption.IGNORE_CASE), "will not")
                capitalizeSentences(clean)
            }
            EnhancementMode.AI_PROMPT -> {
                val body = formatted.trimEnd('.', '!', '?')
                "Goal: $body.\nRequirements:\n- Be concise, accurate, and actionable."
            }
        }
    }
}
