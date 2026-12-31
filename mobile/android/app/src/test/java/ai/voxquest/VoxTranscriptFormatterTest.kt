package ai.voxquest.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class VoxTranscriptFormatterTest {

    @Test
    fun formatsLowercaseGreetingAndQuestionWithCapsAndQuestionMark() {
        val result = VoxTranscriptFormatter.format("hey hi hello how is it going")
        assertEquals("Hey hi hello, how is it going?", result)
    }

    @Test
    fun formatsStatementWithCapitalizationAndPeriod() {
        val result = VoxTranscriptFormatter.format("send the build to production today")
        assertEquals("Send the build to production today.", result)
    }

    @Test
    fun capitalizesStandaloneIAndExpandsContractions() {
        val result = VoxTranscriptFormatter.format("im sure i cant make it today")
        assertEquals("I'm sure I can't make it today.", result)
    }

    @Test
    fun handlesSpokenPunctuationAndRemovesFillers() {
        val result = VoxTranscriptFormatter.format("um hello comma uh how are you question mark")
        assertEquals("Hello, how are you?", result)
    }

    @Test
    fun collapsesAccidentalStuttersWhilePreservingEmphaticDoubles() {
        val stutter = VoxTranscriptFormatter.format("the the build is very very fast")
        assertEquals("The build is very very fast.", stutter)
    }

    @Test
    fun conciseModeStripsConversationalOpeners() {
        val result = VoxTranscriptFormatter.format("basically please deploy the release", EnhancementMode.CONCISE)
        assertEquals("Please deploy the release.", result)
    }

    @Test
    fun aiPromptModeStructuresDirective() {
        val result = VoxTranscriptFormatter.format("audit the login endpoint", EnhancementMode.AI_PROMPT)
        assertTrue(result.startsWith("Goal: Audit the login endpoint."))
        assertTrue(result.contains("Requirements:"))
    }
}
