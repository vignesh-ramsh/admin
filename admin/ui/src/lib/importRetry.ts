/* What Retry does with an import that failed. The total is saved after the last row of the file has been read, so an
   import without one stopped half-way through reading: the server then reads the whole file again. */

export interface RetryText {
  button: string;
  title: string;
  body: string;
}

export function importRetry(stats: { total: number | null } | null): RetryText {
  return (stats?.total ?? null) === null
    ? {
        button: "Read the file again",
        title: "Read the file again?",
        body: "The file was not read to its end, so nothing has been imported. It is read again from the start, and then waits for your review before anything is written.",
      }
    : {
        button: "Retry failed rows",
        title: "Retry the failed rows?",
        body: "Runs the rows that did not make it in again, using the data already read from the file. Rows that failed on a bad value will fail again; correct the file and start a new import for those.",
      };
}
