package newpipe;

import com.grack.nanojson.JsonArray;
import com.grack.nanojson.JsonObject;
import com.grack.nanojson.JsonParser;
import com.grack.nanojson.JsonWriter;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.schabi.newpipe.extractor.MediaFormat;
import org.schabi.newpipe.extractor.NewPipe;
import org.schabi.newpipe.extractor.ServiceList;
import org.schabi.newpipe.extractor.exceptions.ContentNotAvailableException;
import org.schabi.newpipe.extractor.localization.Localization;
import org.schabi.newpipe.extractor.stream.AudioStream;
import org.schabi.newpipe.extractor.stream.DeliveryMethod;
import org.schabi.newpipe.extractor.stream.Stream;
import org.schabi.newpipe.extractor.stream.StreamExtractor;
import org.schabi.newpipe.extractor.stream.SubtitlesStream;
import org.schabi.newpipe.extractor.stream.VideoStream;

/**
 * Extracts YouTube videos for utils/newpipe.js. Reads one JSON request per line from stdin
 * ({"id": 1, "videoId": "..."}) and writes one JSON answer per line to stdout, in any order. Ends when stdin closes.
 */
public final class Worker {
    private static final int PARALLEL_EXTRACTIONS = 4;
    private static final int ATTEMPTS = 4;
    private static final Pattern FILE_SIZE = Pattern.compile("[?&]clen=(\\d+)");

    public static void main(String[] args) throws Exception {
        PrintStream answers = new PrintStream(System.out, true, StandardCharsets.UTF_8);
        System.setOut(System.err); // stdout carries answers only
        NewPipe.init(new HttpDownloader(), Localization.DEFAULT);

        ExecutorService pool = Executors.newFixedThreadPool(PARALLEL_EXTRACTIONS);
        BufferedReader requests = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        for (String line; (line = requests.readLine()) != null; ) {
            JsonObject request = JsonParser.object().from(line);
            pool.execute(() -> {
                String answer = JsonWriter.string(answer(request));
                synchronized (answers) {
                    answers.println(answer);
                }
            });
        }
        System.exit(0);
    }

    private static JsonObject answer(JsonObject request) {
        JsonObject answer = new JsonObject();
        answer.put("id", request.get("id"));
        try {
            answer.put("result", extract(request.getString("videoId")));
        } catch (ContentNotAvailableException e) {
            answer.put("error", "VIDEO_UNAVAILABLE");
            answer.put("message", String.valueOf(e.getMessage()));
        } catch (StreamsRefusedException e) {
            answer.put("error", "STREAMS_REFUSED");
            answer.put("message", e.getMessage());
        } catch (Exception | LinkageError | StackOverflowError e) {
            e.printStackTrace();
            answer.put("error", "EXTRACTION_FAILED");
            answer.put("message", String.valueOf(e.getMessage()));
        }
        return answer;
    }

    /**
     * YouTube gives some extractions links that answer 403 past the first minute or so. All links of an extraction
     * share that fate, and a new extraction usually gets good ones.
     */
    private static JsonObject extract(String videoId) throws Exception {
        for (int attempt = 0; attempt < ATTEMPTS; attempt++) {
            StreamExtractor extractor = fetch(videoId);
            if (servesWholeFile(extractor)) return describe(extractor);
        }
        throw new StreamsRefusedException();
    }

    private static StreamExtractor fetch(String videoId) throws Exception {
        StreamExtractor extractor =
                ServiceList.YouTube.getStreamExtractor("https://www.youtube.com/watch?v=" + videoId);
        try {
            extractor.fetchPage();
        } catch (ContentNotAvailableException e) {
            // YouTube sometimes answers "The page needs to be reloaded", and then works.
            if (e.getMessage() == null || !e.getMessage().contains("reload")) throw e;
            extractor.fetchPage();
        }
        return extractor;
    }

    private static boolean servesWholeFile(StreamExtractor extractor) throws Exception {
        for (Stream stream : extractor.getAudioStreams()) {
            if (!isFile(stream)) continue;
            Matcher size = FILE_SIZE.matcher(stream.getContent());
            if (!size.find()) continue;
            long lastByte = Long.parseLong(size.group(1)) - 1;
            Map<String, List<String>> range = Map.of("Range", List.of("bytes=" + lastByte + "-" + lastByte));
            return NewPipe.getDownloader().get(stream.getContent(), range).responseCode() == 206;
        }
        return true; // nothing to check, e.g. a video without sound
    }

    private static JsonObject describe(StreamExtractor extractor) throws Exception {
        JsonObject result = new JsonObject();
        result.put("title", extractor.getName());
        result.put("description", extractor.getDescription().content());
        result.put("durationMs", extractor.getLength() * 1000);
        result.put("thumbnailUrl", extractor.getThumbnails().isEmpty() ? null : extractor.getThumbnails().getLast().getUrl());
        result.put("video", videos(extractor.getVideoOnlyStreams()));
        result.put("muxed", videos(extractor.getVideoStreams()));
        result.put("audio", audios(extractor.getAudioStreams()));
        result.put("subtitles", subtitles(extractor.getSubtitles(MediaFormat.VTT)));
        return result;
    }

    private static JsonArray videos(List<VideoStream> streams) {
        JsonArray list = new JsonArray();
        for (VideoStream stream : streams) {
            if (!isFile(stream)) continue;
            JsonObject item = describe(stream);
            item.put("quality", stream.getResolution());
            item.put("width", stream.getWidth());
            item.put("height", stream.getHeight());
            item.put("fps", stream.getFps());
            item.put("bitrate", stream.getBitrate());
            item.put("codec", stream.getCodec());
            list.add(item);
        }
        return list;
    }

    private static JsonArray audios(List<AudioStream> streams) {
        JsonArray list = new JsonArray();
        for (AudioStream stream : streams) {
            if (!isFile(stream)) continue;
            JsonObject item = describe(stream);
            item.put("bitrate", stream.getBitrate());
            item.put("codec", stream.getCodec());
            item.put("language", stream.getAudioLocale() == null ? null : stream.getAudioLocale().toLanguageTag());
            item.put("trackType", stream.getAudioTrackType() == null ? null : stream.getAudioTrackType().name());
            list.add(item);
        }
        return list;
    }

    private static JsonArray subtitles(List<SubtitlesStream> streams) {
        JsonArray list = new JsonArray();
        for (SubtitlesStream stream : streams) {
            JsonObject item = describe(stream);
            item.put("language", stream.getLanguageTag());
            item.put("label", stream.getDisplayLanguageName());
            item.put("autoGenerated", stream.isAutoGenerated());
            list.add(item);
        }
        return list;
    }

    /** Leaves out segmented streams, which a plain video element cannot open. */
    private static boolean isFile(Stream stream) {
        return stream.isUrl() && stream.getDeliveryMethod() == DeliveryMethod.PROGRESSIVE_HTTP;
    }

    private static JsonObject describe(Stream stream) {
        JsonObject item = new JsonObject();
        item.put("url", stream.getContent());
        item.put("mimeType", stream.getFormat() == null ? null : stream.getFormat().getMimeType());
        return item;
    }

    private static final class StreamsRefusedException extends Exception {
        StreamsRefusedException() {
            super("YouTube refuses to serve the whole file");
        }
    }
}
