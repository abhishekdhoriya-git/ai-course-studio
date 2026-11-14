<#
  Local narration synthesis with the Windows System.Speech (SAPI 5) voices. No network, no paid service.

  -BeatsFile  UTF-8 text, one line per beat: the beat text as base64 of UTF-8 (so any text survives the command line).
  -OutDir     receives beat-0000.wav, beat-0001.wav ... as 16 kHz 16-bit mono PCM.
  The output is requested at exactly 16 kHz mono because System.Speech converts a word's stream offset to time with a
  fixed 16 kHz/16-bit/mono byte rate: at any other output rate every AudioPosition is scaled by rate/16000.

  stdout, tab separated:
    B<TAB>beatIndex<TAB>voiceName<TAB>culture                       (beat finished)
    W<TAB>beatIndex<TAB>charPosition<TAB>charCount<TAB>audioTicks   (word start; 1 tick = 100 ns)
  stderr carries errors. Exit code: 0 ok, 1 failure, 3 requested voice not installed in this PowerShell host.

  Word events are collected by a compiled C# class that pumps its own FIFO synchronization context, so they arrive in
  order and all of them are processed before a beat is reported (no Register-ObjectEvent queueing). The C# stays at
  language level 5 because Windows PowerShell 5.1 compiles Add-Type with the .NET Framework csc. Windows PowerShell
  lists the two Desktop voices; PowerShell 7 also lists the OneCore voices (David, Mark, Zira).
#>
param(
    [string]$BeatsFile = '',
    [string]$OutDir = '',
    [string]$Voice = '',
    [int]$Rate = 0
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech

# .NET (PowerShell 7) replaces the default Add-Type references when any are given, so name the facades explicitly there.
$references = @('System.Speech')
if ($PSVersionTable.PSEdition -eq 'Core') {
    $references += @('System.Runtime', 'System.Collections', 'System.Threading', 'System.ComponentModel.Primitives', 'System.ComponentModel.EventBasedAsync', 'System.Console', 'System.Runtime.Extensions', 'netstandard')
}

Add-Type -ReferencedAssemblies $references -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Globalization;
using System.IO;
using System.Speech.AudioFormat;
using System.Speech.Synthesis;
using System.Threading;

public static class SapiCollector
{
    private sealed class QueueContext : SynchronizationContext
    {
        private readonly Queue<KeyValuePair<SendOrPostCallback, object>> queue = new Queue<KeyValuePair<SendOrPostCallback, object>>();
        private readonly object gate = new object();

        public override void Post(SendOrPostCallback callback, object state)
        {
            lock (gate)
            {
                queue.Enqueue(new KeyValuePair<SendOrPostCallback, object>(callback, state));
                Monitor.Pulse(gate);
            }
        }

        public override void Send(SendOrPostCallback callback, object state)
        {
            callback(state);
        }

        public bool PumpOne(int timeoutMs)
        {
            KeyValuePair<SendOrPostCallback, object> item;
            lock (gate)
            {
                if (queue.Count == 0) Monitor.Wait(gate, timeoutMs);
                if (queue.Count == 0) return false;
                item = queue.Dequeue();
            }
            item.Key(item.Value);
            return true;
        }
    }

    private static string ResolveVoice(SpeechSynthesizer synth, string requested, TextWriter error)
    {
        List<string> names = new List<string>();
        foreach (InstalledVoice installed in synth.GetInstalledVoices())
        {
            if (installed.Enabled) names.Add(installed.VoiceInfo.Name);
        }
        if (string.IsNullOrEmpty(requested)) return synth.Voice.Name;
        foreach (string name in names)
        {
            if (string.Equals(name, requested, StringComparison.OrdinalIgnoreCase)) return name;
        }
        List<string> partial = new List<string>();
        foreach (string name in names)
        {
            if (name.IndexOf(requested, StringComparison.OrdinalIgnoreCase) >= 0) partial.Add(name);
        }
        if (partial.Count == 1) return partial[0];
        error.WriteLine("voice \"" + requested + "\" " + (partial.Count == 0 ? "is not installed" : "is ambiguous") + " in this PowerShell host; installed voices: " + string.Join(", ", names.ToArray()));
        return null;
    }

    public static int Run(string[] texts, string voice, int rate, string[] wavPaths, TextWriter output, TextWriter error)
    {
        QueueContext context = new QueueContext();
        SynchronizationContext.SetSynchronizationContext(context);
        AsyncOperationManager.SynchronizationContext = context;

        for (int index = 0; index < texts.Length; index++)
        {
            List<string> records = new List<string>();
            bool completed = false;
            Exception failure = null;
            string voiceName;
            string culture;

            using (SpeechSynthesizer synth = new SpeechSynthesizer())
            {
                voiceName = ResolveVoice(synth, voice, error);
                if (voiceName == null) return 3;
                synth.SelectVoice(voiceName);
                culture = synth.Voice.Culture.Name;
                synth.Rate = rate;
                synth.Volume = 100;
                synth.SetOutputToWaveFile(wavPaths[index], new SpeechAudioFormatInfo(16000, AudioBitsPerSample.Sixteen, AudioChannel.Mono));
                int beat = index;
                synth.SpeakProgress += delegate(object sender, SpeakProgressEventArgs e)
                {
                    records.Add("W\t" + beat.ToString(CultureInfo.InvariantCulture) + "\t" + e.CharacterPosition.ToString(CultureInfo.InvariantCulture) + "\t" + e.CharacterCount.ToString(CultureInfo.InvariantCulture) + "\t" + e.AudioPosition.Ticks.ToString(CultureInfo.InvariantCulture));
                };
                synth.SpeakCompleted += delegate(object sender, SpeakCompletedEventArgs e)
                {
                    failure = e.Error;
                    completed = true;
                };
                synth.SpeakAsync(texts[index]);
                DateTime deadline = DateTime.UtcNow.AddMinutes(10);
                while (!completed)
                {
                    if (DateTime.UtcNow > deadline) throw new TimeoutException("SAPI did not finish beat " + index.ToString(CultureInfo.InvariantCulture));
                    context.PumpOne(250);
                }
                while (context.PumpOne(0)) { }
                synth.SetOutputToNull();
            }

            if (failure != null) throw failure;
            output.WriteLine("B\t" + index.ToString(CultureInfo.InvariantCulture) + "\t" + voiceName + "\t" + culture);
            foreach (string record in records) output.WriteLine(record);
        }
        output.Flush();
        return 0;
    }
}
'@

try {
    if ($BeatsFile -eq '' -or $OutDir -eq '') { throw 'BeatsFile and OutDir are required' }
    $lines = @([System.IO.File]::ReadAllLines($BeatsFile) | Where-Object { $_ -ne '' })
    if ($lines.Count -eq 0) { throw 'no beats to speak' }
    [string[]]$texts = @($lines | ForEach-Object { [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($_)) })
    [string[]]$wavPaths = @(0..($texts.Count - 1) | ForEach-Object { Join-Path $OutDir ('beat-{0:D4}.wav' -f $_) })
    $code = [SapiCollector]::Run($texts, $Voice, $Rate, $wavPaths, [Console]::Out, [Console]::Error)
    exit $code
}
catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
}
