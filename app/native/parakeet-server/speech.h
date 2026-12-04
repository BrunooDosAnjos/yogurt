#pragma once

#include "whisper.h"
#include <algorithm>
#include <cmath>
#include <stdexcept>
#include <vector>

// Presence only: one speech frame keeps the whole chunk, including a short answer and its quiet consonants.
inline bool has_speech(whisper_vad_context * ctx, const std::vector<float> & pcm) {
    if (!ctx) return true;
    const auto detects = [&](const std::vector<float> & samples, int frames) {
        if (!whisper_vad_detect_speech(ctx, samples.data(), (int) samples.size())) {
            throw std::runtime_error("failed to check speech presence");
        }
        const float * probs = whisper_vad_probs(ctx);
        int run = 0;
        for (int i = 0; i < whisper_vad_n_probs(ctx); i++) {
            run = probs[i] >= 0.5f ? run + 1 : 0;
            if (run >= frames) return true;
        }
        return false;
    };
    if (detects(pcm, 1)) return true;
    float peak = 0;
    for (float x : pcm) peak = std::max(peak, std::abs(x));
    if (peak == 0 || peak >= 0.5f) return false;
    // A quiet mic gets another check at normal volume; the decoder still receives the original samples.
    std::vector<float> louder(pcm);
    for (float & x : louder) x = (x / peak) * 0.5f;
    // Gain can create isolated probability spikes in noise: require two adjacent 32 ms speech frames on this retry.
    return detects(louder, 2);
}
