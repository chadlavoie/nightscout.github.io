# Glucose Peaks

A local dashboard for finding sharp rises and falls in Nightscout CGM history. It looks for fast changes in both directions at a local peak or trough, even when all of the readings stay in range.

## Run

With Node.js 20 or later, run from the repository root.

```sh
npm --prefix tools/glucose-peaks start
```

Open [Glucose Peaks](http://127.0.0.1:8788/). The dashboard starts with two weeks of synthetic readings. Set `PORT` to use another port.

For your own readings, pick the dates and open **Data & detection**. Enter your Nightscout HTTPS site and its read token, then select **Load selected dates**. The dashboard reads CGM entries within that window plus up to two hours of context on either side. You can also import a Nightscout JSON entries array, an object with an `entries` array, or an array of `timestamp` and `glucose` readings. Use mg/dL and timestamps in ISO 8601 (with offsets) or epoch milliseconds. Imported histories open to their most recent 30 days, and you can select any window of up to 90 calendar days within the file.

## Read the dashboard

- Switch **Count by** among reversal, estimated start, and estimated end to see how their clock times cluster. Start and end counts omit boundaries that reach the edge of the recorded data.
- The time-of-day chart divides the counts in each four-hour block by that block’s observed CGM time. It also shows the raw counts and observed hours.
- Select a map cell or a cluster to inspect the observed readings. Dashed lines mark the selected turn’s estimated boundaries. The turn table gives exact displayed times and average slopes into and out of each turn.
- Adjust the minimum speed and magnitude to see whether the pattern holds under a looser or stricter definition. The cluster pause controls how far apart detected turns can be grouped. Single turns appear as one-turn clusters.

The default turn requires a change of at least 18 mg/dL and an average speed of at least 1.5 mg/dL/min over 12–20 minutes on each side. It requires at least two supporting moves on each side to reduce isolated sensor spikes. The boundaries extend to the ends of the qualifying legs while readings keep moving at least 0.4 mg/dL/min. Gaps longer than 10 minutes break the trace and exclude the missing interval from coverage. Device time zone is used for clock grouping. This is an exploratory description of CGM shape and timing. It does not establish whether a turn caused a symptom.

The local server binds to loopback. Imported files stay in the tab, and live requests send the read token only to the supplied Nightscout site. The tool does not fetch insulin or treatments, write data to Nightscout, or store the history or token on disk.

Run the detector and Nightscout paging checks with `npm --prefix tools/glucose-peaks test`.
