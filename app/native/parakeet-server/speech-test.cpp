// Run parakeet-speech-test with the packaged VAD model and resources/speed/clip.wav.
#include "speech.h"
#include "common-whisper.h"
#include <cstdint>
#include <cstdio>
#include <memory>

int main(int argc, char ** argv) {
    if (argc != 3) return 2;
    auto params = whisper_vad_default_context_params();
    params.n_threads = 1;
    params.use_gpu = false;
    std::unique_ptr<whisper_vad_context, decltype(&whisper_vad_free)> vad(
        whisper_vad_init_from_file_with_params(argv[1], params), whisper_vad_free);
    if (!vad) return 2;
    const auto check = [](bool ok, const char * name) {
        if (!ok) throw std::runtime_error(name);
        printf("PASS %s\n", name);
    };
    std::vector<float> silence(16000);
    check(!has_speech(vad.get(), silence), "silence");
    std::vector<float> noise(32000);
    uint32_t seed = 1;
    for (int i = 4000; i < 28000; i++) {
        seed = seed * 1664525u + 1013904223u;
        noise[i] = ((seed >> 8) / 8388608.0f - 1) * (i % 8000 < 4800 ? 0.2f : 0.002f);
    }
    check(!has_speech(vad.get(), noise), "generated noise bursts");
    for (float & x : noise) x *= 0.01f;
    check(!has_speech(vad.get(), noise), "quiet noise bursts after gain check");

    std::vector<float> speech;
    std::vector<std::vector<float>> channels;
    if (!read_audio_data(argv[2], speech, channels, false) || speech.size() < 8000) return 2;
    speech.resize(8000);
    check(has_speech(vad.get(), speech), "short speech fixture without minimum speech duration");
    float peak = 0;
    for (float x : speech) peak = std::max(peak, std::abs(x));
    for (float & x : speech) x = std::round(x / peak * 0.003f * 32767) / 32767;
    const auto original = speech;
    check(has_speech(vad.get(), speech), "quiet short speech in 16-bit PCM");
    check(speech == original, "decoder samples unchanged");
    check(!has_speech(vad.get(), silence), "speech state does not leak to the next chunk");
    check(has_speech(nullptr, speech), "missing optional detector preserves speech");
}
