// The GraphQL the backend asks of GitHub: one question per view.
const WHO = 'author{login avatarUrl}';
const ACTOR = 'actor{login avatarUrl}';

const PR = `query($owner:String!,$name:String!,$n:Int!){
  viewer{login}
  repository(owner:$owner,name:$name){
    nameWithOwner viewerPermission
    pullRequest(number:$n){
      id number url title state isDraft merged mergedAt closed createdAt updatedAt
      ${WHO}
      baseRefName headRefName headRefOid baseRefOid isCrossRepository headRepositoryOwner{login}
      additions deletions changedFiles mergeable reviewDecision viewerDidAuthor
      bodyHTML
      labels(first:20){nodes{name color}}
      commits(last:1){nodes{commit{oid statusCheckRollup{state contexts(first:100){nodes{__typename
        ... on CheckRun{name status conclusion detailsUrl startedAt completedAt checkSuite{workflowRun{workflow{name}}}}
        ... on StatusContext{context state targetUrl description}
      }}}}}}
      files(first:100){totalCount nodes{path additions deletions changeType}}
      latestReviews(first:30){nodes{${WHO} state submittedAt}}
      reviewRequests(first:30){nodes{requestedReviewer{__typename ... on User{login} ... on Team{name} ... on Bot{login} ... on Mannequin{login}}}}
      reviewThreads(first:100){nodes{id isResolved isOutdated path line originalLine startLine diffSide resolvedBy{login}
        comments(first:50){nodes{id databaseId ${WHO} bodyHTML createdAt url diffHunk}}}}
      timelineItems(first:200,itemTypes:[ISSUE_COMMENT,PULL_REQUEST_REVIEW,PULL_REQUEST_COMMIT,MERGED_EVENT,CLOSED_EVENT,REOPENED_EVENT,READY_FOR_REVIEW_EVENT,HEAD_REF_FORCE_PUSHED_EVENT,REVIEW_REQUESTED_EVENT]){nodes{__typename
        ... on IssueComment{id databaseId ${WHO} bodyHTML createdAt url}
        ... on PullRequestReview{id databaseId ${WHO} state bodyHTML submittedAt createdAt url comments{totalCount}}
        ... on PullRequestCommit{commit{oid abbreviatedOid messageHeadline committedDate author{name user{login avatarUrl}} statusCheckRollup{state}}}
        ... on MergedEvent{${ACTOR} createdAt mergeRefName}
        ... on ClosedEvent{${ACTOR} createdAt}
        ... on ReopenedEvent{${ACTOR} createdAt}
        ... on ReadyForReviewEvent{${ACTOR} createdAt}
        ... on HeadRefForcePushedEvent{${ACTOR} createdAt}
        ... on ReviewRequestedEvent{${ACTOR} createdAt requestedReviewer{__typename ... on User{login} ... on Team{name} ... on Bot{login} ... on Mannequin{login}}}
      }}
    }
  }
}`;

const ISSUE = `query($owner:String!,$name:String!,$n:Int!){
  viewer{login}
  repository(owner:$owner,name:$name){
    nameWithOwner
    issueOrPullRequest(number:$n){__typename
      ... on PullRequest{number}
      ... on Issue{id number url title state stateReason createdAt updatedAt closedAt
        ${WHO}
        bodyHTML
        labels(first:30){nodes{name color description}}
        assignees(first:10){nodes{login avatarUrl}}
        milestone{title}
        comments(first:100){totalCount nodes{id databaseId ${WHO} bodyHTML createdAt url}}
      }
    }
  }
}`;

// One list of open pull requests. Each list is its own call: three searches in one query, each with the state
// of its last commit's checks, run past GitHub's ten seconds on a busy account.
const SEARCH = `query($q:String!,$first:Int!){
  search(query:$q,type:ISSUE,first:$first){nodes{... on PullRequest{number title url isDraft state updatedAt additions deletions reviewDecision
    ${WHO} repository{nameWithOwner} comments{totalCount}
    commits(last:1){nodes{commit{statusCheckRollup{state}}}}}}}
}`;

module.exports = { PR, ISSUE, SEARCH };
