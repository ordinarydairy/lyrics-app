import CoreMedia

extension CMSampleBuffer {
    /// The sound as one channel, or nil when it is in a form that is not expected here. iOS hands over whole numbers of
    /// 16 bits, in either order, or fractions of 32 bits.
    var mono: (samples: [Float], sampleRate: Double)? {
        guard let format = formatDescription?.audioStreamBasicDescription, format.mFormatID == kAudioFormatLinearPCM,
              format.mSampleRate > 0, numSamples > 0 else { return nil }
        let isFloat = format.mFormatFlags & kAudioFormatFlagIsFloat != 0, isSwapped = format.mFormatFlags & kAudioFormatFlagIsBigEndian != 0
        let bits = format.mBitsPerChannel
        guard isFloat ? bits == 32 && !isSwapped : bits == 16 else { return nil }
        var out = [Float](repeating: 0, count: numSamples), channels: Float = 0
        let read: Void? = try? withAudioBufferList { list, _ in
            for part in list {
                // One buffer holds one channel, or all of them in turn.
                let width = max(1, Int(part.mNumberChannels))
                guard let data = part.mData else { continue }
                let count = min(out.count, Int(part.mDataByteSize) / Int(bits / 8) / width)
                if isFloat {
                    let values = data.assumingMemoryBound(to: Float.self)
                    for i in 0..<count { for channel in 0..<width { out[i] += values[i * width + channel] } }
                } else {
                    let values = data.assumingMemoryBound(to: Int16.self)
                    for i in 0..<count {
                        for channel in 0..<width {
                            let value = values[i * width + channel]
                            out[i] += Float(isSwapped ? value.byteSwapped : value) / 32768
                        }
                    }
                }
                channels += Float(width)
            }
        }
        guard read != nil, channels > 0 else { return nil }
        return (out.map { $0 / channels }, format.mSampleRate)
    }

    /// When the sound was made, on the clock of the phone, or now when it was marked with another clock.
    func made(now: Double) -> Double {
        let time = presentationTimeStamp.seconds
        return abs(time - now) < 2 ? time : now
    }
}
